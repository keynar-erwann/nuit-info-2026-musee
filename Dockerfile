# Image de l'agent vocal des PNJ (visiteurs du musée) pour LiveKit Cloud (`lk agent create` / `lk agent deploy`).
# Seuls l'agent, le serveur MCP du musée et les données (museum, npcs, dialogues) y entrent (voir .dockerignore) :
# aucune clé, les identifiants LiveKit sont injectés par LiveKit Cloud.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    # L'agent lance le serveur MCP du musée en sous-processus (le site n'est pas en ligne).
    MCP_TRANSPORT=stdio

RUN adduser --disabled-password --gecos "" --uid 10001 appuser
WORKDIR /app

COPY backend/requirements-agent.txt backend/
RUN pip install -r backend/requirements-agent.txt

COPY data/ data/
COPY backend/agent.py backend/museum.py backend/mcp_server.py backend/dialogue.py backend/actions.py backend/mcp_app.html backend/
WORKDIR /app/backend
USER appuser
# Modèles locaux (VAD) téléchargés dans l'image (cache de appuser) : rien à télécharger au démarrage.
RUN python agent.py download-files

CMD ["python", "agent.py", "start"]
