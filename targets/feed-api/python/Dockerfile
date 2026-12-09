FROM python:3.13.18-slim AS deps
ENV PYTHONDONTWRITEBYTECODE=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY requirements.txt ./
RUN pip install --root-user-action=ignore -r requirements.txt

# docker build --target test . : runs the unit tests in this exact image.
FROM deps AS test
COPY requirements-dev.txt ./
RUN pip install --root-user-action=ignore -r requirements-dev.txt
COPY app ./app
COPY tests ./tests
RUN python -m pytest -q

FROM deps
ENV PYTHONUNBUFFERED=1 PORT=8080
COPY app ./app
USER nobody
EXPOSE 8080
CMD ["python", "-m", "app"]
