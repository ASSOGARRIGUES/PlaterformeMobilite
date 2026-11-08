#!/bin/bash
set -e

# Les sessions SSH n'héritent pas de l'environnement du conteneur : on le recopie (lisible par claude seul)
declare -px | grep -v -E '^declare -x (HOME|PATH|PWD|OLDPWD|SHLVL|HOSTNAME|TERM|_|USER|LOGNAME|SHELL)=' > /run/toolbox/env.sh
chmod 600 /run/toolbox/env.sh
# bash lancé par sshd lit ~/.bashrc (et non BASH_ENV) : on le régénère, environnement et dossier de travail compris
printf '[ -f /run/toolbox/env.sh ] && . /run/toolbox/env.sh\ncd /backend\nPS1="\\u@preprod:\\w\\$ "\n' > ~/.bashrc
printf '. ~/.bashrc\n' > ~/.bash_profile

# Clé d'hôte persistante (volume) : l'empreinte ne change pas d'un déploiement à l'autre
[ -f /hostkeys/ssh_host_ed25519_key ] || ssh-keygen -q -t ed25519 -N '' -f /hostkeys/ssh_host_ed25519_key

exec /usr/sbin/sshd -D -e -f /etc/toolbox/sshd_config
