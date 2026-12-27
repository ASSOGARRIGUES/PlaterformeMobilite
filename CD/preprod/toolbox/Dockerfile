# Image de la toolbox : le backend (manage.py, dépendances, psql) + un sshd sans privilèges.
ARG BACK_IMAGE
FROM ${BACK_IMAGE}

USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssh-server less procps jq \
    && rm -rf /var/lib/apt/lists/* \
    # « * » : compte sans mot de passe mais non verrouillé, donc connexion par clé possible
    && useradd -m -u 1000 -s /bin/bash -p '*' claude \
    && mkdir -p /etc/toolbox /hostkeys /run/toolbox \
    && chown claude:claude /hostkeys /home/claude

COPY sshd_config /etc/toolbox/sshd_config
COPY entrypoint.sh /usr/local/bin/toolbox-entrypoint
RUN chmod 755 /usr/local/bin/toolbox-entrypoint

# Le HEALTHCHECK du backend (port 8000) ne s'applique pas ici
HEALTHCHECK NONE

USER claude
WORKDIR /backend
ENV PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["toolbox-entrypoint"]
