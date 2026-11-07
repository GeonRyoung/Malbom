import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_postman_covers_every_implemented_operation():
    catalog = json.loads((ROOT / "contracts/api-catalog.json").read_text(encoding="utf-8"))
    collection = json.loads(
        (ROOT / "tests/postman/MalBom.local.postman_collection.json").read_text(encoding="utf-8")
    )
    expected = {
        item["operationId"] for item in catalog["operations"] if item["status"] == "implemented"
    }
    covered = {
        item["request"]["description"].removeprefix("operationId: ")
        for item in collection["item"]
        if item["request"]["description"].startswith("operationId: ")
    }
    assert covered == expected
    defaults = {value["key"]: value["value"] for value in collection["variable"]}
    assert defaults["baseUrl"] == "http://127.0.0.1:18081/api/v1"
    assert defaults["mailpitUrl"] == "http://127.0.0.1:18026"
    # No shared cookies, passwords or tokens are saved in the committed artifact.
    assert set(defaults) == {"baseUrl", "mailpitUrl", "origin"}
