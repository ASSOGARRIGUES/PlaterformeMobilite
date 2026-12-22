# Préprod et démo en local

Données fictives uniquement. Avec `PREPROD=True`, la base SQLite est `backend/db_preprod.sqlite3` : la base de dev (`db.sqlite3`) n'est jamais touchée.

```bash
# E-mails attrapés par Mailpit (boîte de réception : http://localhost:8025)
docker run -d --name mailpit-demo -p 1025:1025 -p 8025:8025 axllent/mailpit

# Variables de la démo
export PREPROD=True EMAIL_HOST=localhost EMAIL_PORT=1025 EMAIL_USE_TLS=False \
  DEFAULT_FROM_EMAIL=demo@plateforme-mobilite.test BASE_URL=http://localhost:5174 \
  URL_CSRF=http://localhost:5174 DEFAULT_SUPER_EMAIL=admin@example.com DEFAULT_SUPER_PASSWORD=admin

cd backend
python manage.py migrate
python manage.py preprod_reset --yes      # efface puis recrée le jeu, lance le contrôle quotidien
python manage.py runserver 0.0.0.0:8000

# Front avec le badge « Démo », sur un autre port que le front de dev
cd frontend && VITE_PREPROD=true npx vite dev --host --port 5174
```

Comptes : `garagiste1`, `garagiste2`, `responsable-garagiste`, `referent1`, `referent2`, `responsable-referents` (`@example.com`, mot de passe `Preprod-2026`), et le superutilisateur de `DEFAULT_SUPER_*`. Liste : `python manage.py preprod_users`.

Scénarios du garage (une plaque = une situation) : `SCENARIOS` en tête de `scenarios.py`. Les dates sont comptées depuis le jour du reset : refaire un reset avant chaque démo.
