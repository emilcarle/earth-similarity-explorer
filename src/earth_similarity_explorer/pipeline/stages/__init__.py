"""The pipeline stages, one module each, run by DVC with python -m.

A stage imports the pipeline's libraries but never another stage. Stages pass their
results to each other only through the files they write.
"""
