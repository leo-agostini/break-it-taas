FROM rust:1.99.1-slim AS build
WORKDIR /src
# Build dependencies once, in their own layer, before the sources change.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
    && cargo build --release --locked && rm -rf src
COPY src ./src
RUN touch src/main.rs && cargo build --release --locked

# docker build --target test . : runs the unit tests with the same toolchain.
FROM build AS test
RUN cargo test --release --locked

FROM gcr.io/distroless/cc-debian13:nonroot
COPY --from=build /src/target/release/feed-api-rust /feed
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/feed"]
