# Image of the search API.

# Build and run from the project root with
#     docker build --platform linux/arm64 -t earth-similarity-api .
#     docker run --rm -p 8080:8080 -v "$PWD/data/release:/app/data/release:ro" earth-similarity-api
# and point the web page's dev server at it by starting it in web/ with
#     API_PORT=8080 npm run dev

# BUILD STAGE
# Installs the API's packages and the project into a virtual environment with uv
FROM python:3.14-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.6 /uv /bin/uv
# Compile the packages to bytecode now, so the API doesn't compile them at each start.
# Copy files out of uv's cache instead of linking them, since the cache stays behind.
# Use the image's Python and never download another.
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
# Install the API's packages without the project first, so a code change reuses this
# layer. The pipeline's packages and the dev tools are left out.
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-default-groups --no-install-project
# Install the project itself as a regular package, so the run stage needs no source
COPY pyproject.toml uv.lock README.md ./
COPY src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-default-groups --no-editable

# RUN STAGE
# Holds Python, the virtual environment and the Lambda Web Adapter, without uv or source
FROM python:3.14-slim
# The Lambda Web Adapter passes Lambda's requests to the API as HTTP. It runs only on
# Lambda and does nothing elsewhere.
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0 /lambda-adapter /opt/extensions/lambda-adapter
# The adapter waits until /health answers before Lambda sends the first request
ENV AWS_LWA_READINESS_CHECK_PATH=/health
# Install the XML library that rasterio's GDAL loads from the system, which the slim
# image leaves out, and run as a user without root rights
RUN apt-get update \
    && apt-get install --yes --no-install-recommends libexpat1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 api
COPY --from=build --chown=api:api /app/.venv /app/.venv
USER api
WORKDIR /app
ENV PATH="/app/.venv/bin:$PATH" PORT=8080
# Keep numpy's math library to one thread. It would start one thread per CPU it sees,
# and under a host's CPU limit those threads wait for each other.
ENV OPENBLAS_NUM_THREADS=1
EXPOSE 8080
# Listen on the port that the platform sets in PORT. The exec makes uvicorn the main
# process, so it receives the platform's stop signal.
CMD ["sh", "-c", "exec uvicorn earth_similarity_explorer.api.app:app --host 0.0.0.0 --port \"$PORT\""]
