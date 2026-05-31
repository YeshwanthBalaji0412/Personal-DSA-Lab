# DSA Lab — needs a JDK (javac + JDI tracer), Python 3, and Node together.
FROM eclipse-temurin:25-jdk-jammy

# Python 3 + Node 20 (Node 18+ gives us global fetch for the OpenAI call).
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 curl ca-certificates && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y --no-install-recommends nodejs && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install production deps first (better layer caching).
COPY package*.json ./
RUN npm install --omit=dev

# App source.
COPY . .

# Pre-compile the JDI tracer so the first request is fast.
RUN javac server/tracer/Tracer.java

# Run as a non-root user (defense in depth — code runs inside this container).
RUN useradd --create-home appuser && chown -R appuser /app
USER appuser

ENV PORT=10000
EXPOSE 10000
CMD ["node", "server/index.js"]
