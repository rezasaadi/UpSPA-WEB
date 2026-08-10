FROM mcr.microsoft.com/playwright:v1.62.0-noble AS build

ENV DEBIAN_FRONTEND=noninteractive
ENV PATH=/root/.cargo/bin:$PATH
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /workspace

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential ca-certificates curl pkg-config libssl-dev \
    && rm -rf /var/lib/apt/lists/* \
    && curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal \
    && cargo install wasm-pack --version 0.13.1 --locked

COPY package.json package-lock.json ./
COPY packages/upspa-js/package.json packages/upspa-js/package.json
COPY packages/extension/package.json packages/extension/package.json
RUN npm ci

COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY crates/ crates/
COPY packages/ packages/
COPY scripts/build_wasm.sh scripts/build_wasm.sh
RUN npm run build

FROM mcr.microsoft.com/playwright:v1.62.0-noble

ENV DEBIAN_FRONTEND=noninteractive
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /workspace

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 \
    && rm -rf /var/lib/apt/lists/*

COPY benchmark/ benchmark/
COPY scripts/reproduce.sh scripts/reproduce.sh
COPY --from=build /workspace/node_modules/playwright node_modules/playwright
COPY --from=build /workspace/node_modules/playwright-core node_modules/playwright-core
COPY --from=build /workspace/packages/upspa-js/dist packages/upspa-js/dist
COPY --from=build /workspace/packages/extension/dist packages/extension/dist

CMD ["bash", "scripts/reproduce.sh"]
