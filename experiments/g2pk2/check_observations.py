"""HTTP smoke test against the default (observations-only) local server."""
import argparse
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8774)
    url = f"http://127.0.0.1:{parser.parse_args().port}"
    with urlopen(url + "/api/status", timeout=10) as result:
        assert not json.load(result)["capabilities"]["upload"]
    with urlopen(url + "/examples/observations.json", timeout=10) as result:
        sample = json.load(result)
    assert sample == json.loads((Path(__file__).parent / "examples/observations.json").read_text())
    def post(data, status=200, route="/api/compare-observations", media="application/json"):
        request = Request(url + route, json.dumps(data).encode(), {"Content-Type": media})
        try:
            response = urlopen(request, timeout=30)
        except HTTPError as error:
            response = error
        with response:
            assert response.status == status, (response.status, status)
            return json.load(response)

    result = post(sample)
    diff = result["comparison"]
    assert diff["substitutions"] == 1 and "받침 ㄴ" in result["sentence_feedback"]["summary"]
    items = sample["observations"]
    exact = [*items[:-1], {**items[-1], "phoneId": 44}]
    assert result["reference"]["phone_ids"][-1] == exact[-1]["phoneId"]
    assert post({**sample, "observations": exact})["sentence_feedback"]["judgement"] == "exact_match"
    extra = [*exact, {**exact[-1], "startMs": 480, "endMs": 510}]
    accepted = post({**sample, "observations": extra})["sentence_feedback"]
    assert accepted["ignored_insertion_events"] and not accepted["findings"]
    deleted = post({**sample, "observations": items[:-1]})["comparison"]["alignment"][-1]
    assert deleted["observedInterval"] is None and deleted["playbackInterval"] is not None
    assert post({**sample, "observations": []})["sentence_feedback"]["judgement"] == "difficult_to_assess"
    post({**sample, "video": "forbidden"}, 400)
    post({**sample, "modelVersion": "unknown"}, 400)
    for patch in ({"phoneId": 0}, {"confidence": 2}, {"startMs": 500}, {"endMs": 900}, {"roi": []}):
        post({**sample, "observations": [*items[:-1], {**items[-1], **patch}]}, 400)
    post(sample, 415, media="multipart/form-data")
    post({}, 403, route="/api/predict-upload")
    print("Observation contract, feedback, privacy gate and validation passed.")


if __name__ == "__main__":
    main()
