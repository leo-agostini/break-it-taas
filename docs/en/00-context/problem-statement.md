# Problem Statement

The **Break-It TaaS** project addresses a common pain point for engineering teams: running load tests consistently without requiring every user to hand-write k6 scripts.

## Problem

- Load tools demand specific technical knowledge.
- Manual runs have poor traceability.
- There is no standardized flow for versioning scenarios, running them remotely, and comparing results.

## System objective

Provide a web platform to model load scenarios declaratively, run them remotely, track status, and analyze results with history.

## Current scope

- Domain-oriented backend with use cases for test creation and run creation.
- Reliable dispatch pipeline using a Transactional Outbox.
- Frontend at an early stage.
