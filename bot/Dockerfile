FROM python:3.13-slim
LABEL org.opencontainers.image.title="LLDAP-Subscribe Discord bot" \
      org.opencontainers.image.licenses="GPL-3.0-only"
WORKDIR /app
RUN pip install --no-cache-dir discord.py==2.5.2
COPY register.py LICENSE ./
USER 65534:65534
CMD ["python","register.py"]
