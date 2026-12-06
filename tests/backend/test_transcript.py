"""Transcript reads from Aside 2.0's daemon, the Aside 1.x jsonl fallback, and run detection."""
import asyncio
import json
import shutil
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from tests.backend import support

import config
import runner
import sessions


SESSION_ID = support.SESSION_ID
M = sessions.SEQ_STRIDE


def lifecycle(event, turn_id):
    return {"role": "turn-lifecycle", "event": event, "turnId": turn_id, "timestamp": 1}


def user(text, ts):
    return {"role": "user", "content": [{"type": "text", "text": text}], "timestamp": ts}


def assistant(text, ts, response_id=None):
    message = {"role": "assistant", "content": [{"type": "text", "text": text}], "timestamp": ts}
    if response_id:
        message["responseId"] = response_id
    return message


class DaemonTranscript:
    """A daemon that serves turns the way `sessions.turns.*` does, with call accounting."""

    def __init__(self, turns, revision=0):
        self.turns = turns          # list of dicts: id, ordinal, messages, status, to
        self.revision = revision
        self.calls = []

    def overview(self, turn):
        return {"id": turn["id"], "ordinal": turn["ordinal"], "status": turn.get("status", "completed"),
                "to": turn.get("to", len(turn["messages"])), "bodyVersion": len(turn["messages"]),
                "finishedAt": turn.get("finishedAt")}

    async def call(self, procedure, value, mutation=False):
        self.calls.append((procedure, dict(value)))
        if value.get("sessionId") != SESSION_ID:
            raise AssertionError("unexpected session")
        if procedure == "sessions.turns.list":
            limit = value["limit"]
            ordered = sorted(self.turns, key=lambda turn: turn["ordinal"])
            cursor = value.get("cursor")
            if cursor is not None:
                ordered = [turn for turn in ordered if turn["ordinal"] < cursor]
            page = ordered[-limit:]
            older = ordered[:-limit] if len(ordered) > limit else []
            return {"transcriptRevision": self.revision,
                    "nextCursor": page[0]["ordinal"] if older else None,
                    "turns": [self.overview(turn) for turn in page]}
        if procedure == "sessions.turns.messages":
            turn = next(turn for turn in self.turns if turn["id"] == value["turnId"])
            start = value.get("cursor", 0)
            chunk = turn["messages"][start:start + value["limit"]]
            end = start + len(chunk)
            return {"messages": chunk, "revision": self.revision,
                    "nextCursor": end if end < len(turn["messages"]) else None}
        raise AssertionError(f"unexpected procedure {procedure}")


class TranscriptTests(support.IsolatedBackendTest):
    def setUp(self):
        super().setUp()
        config.SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
        self.session_dir = config.SESSIONS_DIR / f"2026-12-06_{SESSION_ID}"
        self.session_dir.mkdir()
        self.addCleanup(shutil.rmtree, self.session_dir, True)
        sessions.invalidate_index()
        self.addCleanup(sessions.invalidate_index)

    def serve(self, daemon):
        self.native_call.side_effect = daemon.call
        return daemon

    async def test_daemon_messages_normalize_with_turn_positions(self):
        daemon = self.serve(DaemonTranscript([
            {"id": "turn-a", "ordinal": 3, "messages": [
                lifecycle("started", "turn-a"), user("Hello", 10),
                {"role": "system-message", "content": "<recalled_memories/>", "timestamp": 11},
                assistant("Hi", 12, "resp-a"), lifecycle("finished", "turn-a")]},
            {"id": "turn-b", "ordinal": 9, "messages": [
                lifecycle("started", "turn-b"), user("Again", 20), assistant("Sure", 21)]},
        ]))

        messages, offset = await sessions.read_messages(SESSION_ID)

        self.assertEqual([(m["role"], m["seq"]) for m in messages], [
            ("user", 3 * M + 1), ("system", 3 * M + 2), ("assistant", 3 * M + 3),
            ("user", 9 * M + 1), ("assistant", 9 * M + 2),
        ])
        self.assertEqual(messages[2]["responseId"], "resp-a")
        self.assertEqual(offset, 9 * M + 3)
        self.assertNotIn("sessions.messages", [procedure for procedure, _ in daemon.calls])

    async def test_tail_reads_only_newest_turns_it_needs(self):
        turns = [{"id": f"turn-{n}", "ordinal": n * 10, "messages": [
            lifecycle("started", f"turn-{n}"), user(f"q{n}", n), assistant(f"a{n}", n)]}
            for n in range(1, 8)]
        daemon = self.serve(DaemonTranscript(turns))

        messages, _offset = await sessions.read_messages(SESSION_ID, tail=3)

        self.assertEqual([m["blocks"][0]["text"] for m in messages], ["a6", "q7", "a7"])
        fetched = [value["turnId"] for procedure, value in daemon.calls
                   if procedure == "sessions.turns.messages"]
        self.assertEqual(fetched, ["turn-7", "turn-6"])

    async def test_messages_since_skips_older_turns_and_starts_inside_a_turn(self):
        daemon = self.serve(DaemonTranscript([
            {"id": "turn-a", "ordinal": 3, "messages": [user("old", 1), assistant("old", 2)]},
            {"id": "turn-b", "ordinal": 9, "messages": [
                lifecycle("started", "turn-b"), user("steer me", 3), assistant("ok", 4)]},
        ]))

        messages = await sessions.read_messages_since(SESSION_ID, 9 * M + 2)

        self.assertEqual([(m["role"], m["seq"]) for m in messages], [("assistant", 9 * M + 2)])
        cursors = [value.get("cursor") for procedure, value in daemon.calls
                   if procedure == "sessions.turns.messages"]
        self.assertEqual(cursors, [2])

    async def test_position_ends_after_the_newest_turn_including_dropped_entries(self):
        self.serve(DaemonTranscript([
            {"id": "turn-a", "ordinal": 5, "messages": [
                lifecycle("started", "turn-a"), user("Hi", 1), assistant("Yo", 2),
                lifecycle("finished", "turn-a")]},
        ]))

        self.assertEqual(await sessions.position(SESSION_ID), (5 * M + 4, 5 * M + 4))

    async def test_missing_daemon_session_reads_as_empty(self):
        import httpx

        request = httpx.Request("GET", "http://daemon/trpc/sessions.turns.list")
        response = httpx.Response(404, request=request)
        self.native_call.side_effect = httpx.HTTPStatusError("missing", request=request,
                                                             response=response)

        self.assertEqual(await sessions.read_messages(SESSION_ID), ([], 0))
        self.assertEqual(await sessions.position(SESSION_ID), (0, 0))

    async def test_jsonl_session_never_calls_the_daemon(self):
        (self.session_dir / "messages.jsonl").write_text(
            json.dumps(user("legacy", 1)) + "\n" + json.dumps(assistant("answer", 2)) + "\n")

        messages, offset = await sessions.read_messages(SESSION_ID)

        self.assertEqual([(m["role"], m["seq"]) for m in messages], [("user", 0), ("assistant", 1)])
        self.assertEqual(offset, (self.session_dir / "messages.jsonl").stat().st_size)
        self.native_call.assert_not_awaited()

    async def test_tail_follows_a_running_turn_then_drains_it_before_the_next(self):
        running = {"id": "turn-a", "ordinal": 3, "status": "working", "messages": [
            lifecycle("started", "turn-a"), user("Go", 1)]}
        daemon = self.serve(DaemonTranscript([running]))
        received = []
        stream = sessions.tail_messages(SESSION_ID, 0, 0)

        async def take(count):
            while len(received) < count:
                received.append(await stream.__anext__())

        with patch("sessions.config.JSONL_POLL_SEC", 0.0):
            await asyncio.wait_for(take(1), 2)
            running["messages"].append({"role": "toolResult", "toolName": "repl",
                                        "content": [{"type": "text", "text": "done"}],
                                        "timestamp": 2})
            await asyncio.wait_for(take(2), 2)
            # The turn ends and the next starts between two polls.
            running["messages"] += [assistant("Answer", 3, "resp-1"), lifecycle("finished", "turn-a")]
            running["status"] = "completed"
            daemon.turns.append({"id": "turn-b", "ordinal": 8, "status": "working", "messages": [
                lifecycle("started", "turn-b"), user("Next", 4)]})
            await asyncio.wait_for(take(4), 2)
            await stream.aclose()

        self.assertEqual([(m["role"], m["seq"]) for m in received], [
            ("user", 3 * M + 1), ("toolResult", 3 * M + 2),
            ("assistant", 3 * M + 3), ("user", 8 * M + 1),
        ])
        turn_a_cursors = [value["cursor"] for procedure, value in daemon.calls
                          if procedure == "sessions.turns.messages" and value["turnId"] == "turn-a"]
        self.assertEqual(turn_a_cursors[:3], [0, 1, 2])
        self.assertNotIn("sessions.messages", [procedure for procedure, _ in daemon.calls])

    async def test_tail_starts_at_the_requested_position(self):
        self.serve(DaemonTranscript([
            {"id": "turn-a", "ordinal": 3, "messages": [user("old", 1), assistant("old", 2)]},
            {"id": "turn-b", "ordinal": 9, "status": "working", "messages": [user("new", 3)]},
        ]))
        stream = sessions.tail_messages(SESSION_ID, 0, 3 * M + 2)
        with patch("sessions.config.JSONL_POLL_SEC", 0.0):
            first = await asyncio.wait_for(stream.__anext__(), 2)
            await stream.aclose()

        self.assertEqual((first["role"], first["seq"]), ("user", 9 * M))


class ListingOrderTests(support.IsolatedBackendTest):
    async def test_daemon_sessions_sort_by_latest_run_not_metadata_updates(self):
        self.native_call.side_effect = None
        self.native_call.return_value = [
            {"id": "SESSIONREADLATER", "title": "Opened recently", "status": "idle",
             "updatedAt": "2026-12-06T09:00:00.000Z",
             "latestRun": {"startedAt": "2026-12-01T00:00:00.000Z",
                           "finishedAt": "2026-12-01T00:01:00.000Z"}},
            {"id": "SESSIONRANLATEST", "title": "Ran recently", "status": "idle",
             "updatedAt": "2026-12-05T00:00:00.000Z", "ephemeral": True,
             "previewText": "Fresh  answer",
             "latestRun": {"startedAt": "2026-12-05T00:00:00.000Z", "finishedAt": None}},
        ]

        result = await sessions.list_sessions(None)

        self.assertEqual([item["id"] for item in result["items"]],
                         ["SESSIONRANLATEST", "SESSIONREADLATER"])
        self.assertEqual(result["items"][0]["preview"], "Fresh answer")
        self.assertEqual(result["items"][0]["updatedAt"], "2026-12-05T00:00:00Z")


class AnnouncedSessionTests(support.IsolatedBackendTest):
    def test_announcement_names_the_session_and_is_removed_from_output(self):
        run = SimpleNamespace(raw_output=bytearray(
            b"\x1b[2mcreated new session: AbCdEf1234567890\x1b[0m\r\nThe answer\r\n"))

        self.assertEqual(runner.announced_session_id(run), "AbCdEf1234567890")
        self.assertEqual(runner._without_announcement(
            runner._strip_ansi(run.raw_output.decode())).strip(), "The answer")

    async def test_failed_exit_wins_over_announcement_so_browser_recovery_runs(self):
        import os

        class Exited:
            pid = 0
            returncode = 1

            async def wait(self):
                return 1

        async def spawn(_args):
            read_end, write_end = os.pipe()
            os.write(write_end, b"created new session: AbCdEf1234567890\r\n"
                                b"Chrome extension not connected for the requested browser profile\r\n")
            os.close(write_end)
            return Exited(), read_end

        reopen = AsyncMock(return_value=False)
        with patch("runner._spawn", new=spawn), \
                patch("runner.list_session_ids", new=AsyncMock(return_value=[])), \
                patch("runner.sessions.snapshot_dirs", return_value=set()), \
                patch("runner._reopen_browser_profile", new=reopen), \
                patch("runner.log.error"):
            run = await runner.start_run("Hello")
            await asyncio.sleep(0.1)    # let the stream-log reader finish

        self.assertIsNone(run.session_id)
        reopen.assert_awaited_once()

    def test_answer_text_that_mentions_the_phrase_is_not_an_announcement(self):
        run = SimpleNamespace(raw_output=bytearray(
            b"I created new session: notes for you\r\n"))

        self.assertIsNone(runner.announced_session_id(run))


if __name__ == "__main__":
    import unittest
    unittest.main()
