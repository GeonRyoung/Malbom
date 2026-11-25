# MalBom RAG

The wheel contains the `coach/` package from `MoMuSE-AI/MalBom-rag` commit `f309253b31d4332119d9d6270ddf2c942ec5cc6a`. Its SHA-256 is pinned in `uv.lock`.

To update from a reviewed checkout, run `uv build --wheel --out-dir <temporary-directory> <rag-checkout>/coach`, copy the wheel here, and refresh the lock. The API and internal RAG container use the same package and reference data.
