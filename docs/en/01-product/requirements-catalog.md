# Requirements Catalog (baseline)

## Functional Requirements

### RF01 — User registration and authentication
The platform must allow user registration, login, and logout, guaranteeing individual access to the system.

### RF02 — Load test creation
The user must be able to register a new load test by providing a name, description, target URL, number of virtual users, duration, ramp-up, and any other necessary parameters.

### RF03 — Declarative scenario configuration
The platform must allow test scenarios to be defined through forms or a declarative interface, without requiring the user to write scripts manually.

### RF04 — Run scheduling
The system must allow the user to schedule test runs for a specific date and time.

### RF05 — Remote test execution
The platform must send configured tests for execution in a remote environment, such as containers or dedicated machines.

### RF06 — Run tracking
The user must be able to view the test status, such as pending, running, completed, or failed.

### RF07 — Metrics collection
The system must collect and store metrics generated during the run, such as average response time, p95, p99, throughput, and error rate.

### RF08 — Run history
The platform must keep a history of tests performed, allowing results to be consulted later.

### RF09 — Run comparison
The system must allow results from different runs of the same test to be compared, identifying performance improvement or regression.

### RF10 — Report generation
The platform must generate reports with the test results, containing metrics, charts, and a run summary.

### RF11 — Test environment management
The user must be able to register and select different target environments, such as QA, staging, and controlled production.

### RF12 — Completion notification
The system must notify the user when a test run completes or is interrupted by an error.

### RF13 — Execution resource control
The platform must manage the allocation of computational resources to prevent simultaneous tests from interfering with each other.

### RF14 — Test cancellation
The user must be able to manually interrupt a run in progress.

### RF15 — Log viewing
The platform must make run logs available to support failure analysis and auditing.

## Non-Functional Requirements

### RNF01 — Performance
The platform must be able to start a test run within an acceptable time after the user's request, for example, within 30 seconds.

### RNF02 — Scalability
The system must allow execution capacity to grow, supporting an increase in the number of users, scenarios, and simultaneous tests.

### RNF03 — Execution isolation
Each test must run in isolation, preferably in its own container, avoiding interference with the results of other tests.

### RNF04 — Availability
The platform must maintain high availability for creating, tracking, and consulting tests, reducing operational downtime.

### RNF05 — Access security
The system must require authentication to access features and restrict operations according to the user's profile.

### RNF06 — Data confidentiality
Information about users, environments, and results must be stored and transmitted securely.

### RNF07 — Usability
The interface must be simple and intuitive, allowing users with little knowledge of test scripts to configure runs.

### RNF08 — Reliability
The platform must guarantee that stored results faithfully correspond to the run performed, preserving data consistency.

### RNF09 — Maintainability
The system must be developed modularly, making fixes, platform evolution, and the addition of new features easier.

### RNF10 — Portability
The solution must be deployable in different computing environments, such as a VPS, local servers, or cloud providers.

### RNF11 — Auditability
The platform must record relevant actions, such as creating, editing, running, and cancelling tests, for traceability.

### RNF12 — Interface response time
The main screens, such as the test listing and report viewing, must respond in a time appropriate for the user.

### RNF13 — Compatibility
The web interface must work correctly in the main modern browsers.

### RNF14 — Persistence and integrity
Run results must be persisted without data loss, even in the event of partial system failures.

### RNF15 — Extensibility
The architecture must allow future integration with new testing tools, new metric types, and multiple execution nodes.
