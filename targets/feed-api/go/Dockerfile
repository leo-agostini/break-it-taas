# Cross-compiles on the build machine's own architecture (no emulation).
FROM --platform=$BUILDPLATFORM golang:1.26.7-alpine AS build
ARG TARGETOS=linux TARGETARCH
WORKDIR /src
COPY go.mod ./
COPY *.go ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /feed .

# docker build --target test . : runs the unit tests with the same toolchain.
FROM build AS test
RUN go vet ./... && go test ./...

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /feed /feed
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/feed"]
