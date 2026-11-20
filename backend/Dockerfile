FROM python:3.15-slim

# ffmpeg reads the printer's camera; tzdata makes TZ work so the daily print rolls over at local midnight.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg tzdata \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY *.py ./
RUN useradd --system app && mkdir data && chown app data
USER app

# One worker only: the printer connection, camera and daily-print cache all live in this process.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
