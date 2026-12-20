FROM python:3.13-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    BB_ACCELERATION=python \
    PORT=19083

COPY server/ /app/server/
COPY data/ /app/data/
COPY www/ /app/www/

EXPOSE 19083

CMD ["python", "-B", "-X", "utf8", "server/cloud_entry.py"]
