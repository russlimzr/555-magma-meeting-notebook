FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 DATA_DIR=/data PORT=8080
COPY server.py fetch_audio.py ./
COPY public/ ./public/
RUN python fetch_audio.py
EXPOSE 8080
CMD ["python", "server.py"]
