# MalBom RAG

The active 0.1.3 wheel packages the MalBom-rag coach retriever, public pronunciation search and pronunciation-context catalog. Its SHA-256 is pinned in `uv.lock`.

To update from a reviewed checkout, run `uv build --wheel --out-dir <temporary-directory> <rag-checkout>/coach`, copy the wheel here, and refresh the lock. The API and internal RAG container use the same package and reference data.
