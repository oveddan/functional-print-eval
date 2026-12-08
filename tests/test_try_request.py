"""pbe.try_request: a request someone writes themselves runs as a trial and is graded by the general checks only."""
import json

import pytest

from pbe import try_request
from pbe.graders import checks
from pbe.parts import submission
from pbe.runner import tasks

REQUEST = "I need a 20 mm spacer, 12 mm across, for an M5 bolt between two plates."


def test_an_own_request_runs_and_is_graded_by_the_general_checks_only(tmp_path):
    design = submission.parse(tasks.load("m5-spacer").reference)
    arguments = json.dumps({key: value for key, value in design.model_dump().items() if key != "task"})
    sent = []

    def chat(model, messages, tools=None, max_tokens=None, **params):
        sent.append(messages)
        call = {"id": "1", "type": "function", "function": {"name": "submit_design", "arguments": arguments}}
        return {"choices": [{"message": {"role": "assistant", "tool_calls": [call]}}], "usage": {"cost": 0.01}}
    record, folder = try_request.run(REQUEST, "fake", tmp_path, chat=chat)

    assert sent[0][1] == {"role": "user", "content": REQUEST}
    assert record.task == tasks.OWN_REQUEST and record.outcome == "submitted" and record.verdict == "pass"
    assert {finding.check for finding in record.findings} == {check.__name__ for check in checks.ALL}
    assert (folder / "grades.json").exists() and (folder / "transcript.json").exists()
    assert try_request.part_files(folder) == [("spacer", "final", folder / "parts/spacer.stl")]
    assert "Verdict: pass" in try_request.report(record, folder) and "$0.0100" in try_request.report(record, folder)
    with pytest.raises(FileExistsError):  # a second request saved over it would get this one's verdict back
        try_request.run("A different request", "fake", tmp_path, chat=chat)


def submitting(arguments, sent):
    """A fake chat that hands in `arguments` on its first turn, keeping what it was sent."""
    def chat(model, messages, tools=None, max_tokens=None, **params):
        sent.append((messages, tools))
        call = {"id": "1", "type": "function", "function": {"name": "submit_design", "arguments": json.dumps(arguments)}}
        return {"choices": [{"message": {"role": "assistant", "tool_calls": [call]}}], "usage": {"cost": 0.01}}
    return chat


def spacer_with_cups(**to_get):
    design = submission.parse(tasks.load("m5-spacer").reference).model_dump()
    design.pop("task")
    design.pop("assembly")
    entry = {"id": "cup", "item": "aluminum tealight cup", "use": "holding the candle", "size": "38 mm across",
             "where": "a kitchen store", "params": [next(iter(design["params"]))]}
    return {**design, "to_get": [{**entry, **to_get}]}


def submit_schema(tools):
    return next(tool for tool in tools if tool["function"]["name"] == "submit_design")["function"]["parameters"]


def test_without_can_get_nothing_to_get_is_offered(tmp_path):
    sent = []
    design = spacer_with_cups()
    design.pop("to_get")
    try_request.run(REQUEST, "fake", tmp_path, chat=submitting(design, sent))
    messages, tools = sent[0]
    assert "to_get" not in submit_schema(tools)["properties"]
    assert "use only the hardware listed below" in messages[0]["content"]


def test_can_get_offers_things_to_get_and_reports_them_unchecked(tmp_path):
    sent = []
    record, folder = try_request.run(REQUEST, "fake", tmp_path, chat=submitting(spacer_with_cups(), sent), can_get=True)
    messages, tools = sent[0]
    assert "to_get" in submit_schema(tools)["properties"]
    assert "things you tell them to get" in messages[0]["content"] and "`to_get`" in messages[0]["content"]
    assert [entry.id for entry in try_request.things_to_get(folder)] == ["cup"]
    text = try_request.report(record, folder)
    assert "cup: aluminum tealight cup (38 mm across)\n    for: holding the candle" in text and try_request.TO_GET_UNCHECKED in text


def test_a_thing_to_get_naming_an_unknown_param_is_sent_back():
    with pytest.raises(ValueError, match="to_get cup: unknown param nope"):
        submission.Submission.model_validate({"task": "own-request", **spacer_with_cups(params=["nope"])})


def test_a_design_with_nothing_to_get_saves_as_before():
    design = submission.parse(tasks.load("m5-spacer").reference)
    assert "to_get" not in design.dump()
