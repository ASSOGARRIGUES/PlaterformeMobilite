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

## Plaques et PV pour la démo

- **Plaques à viser** avec l'appareil photo du bouton + (scan, story 9.3) : `preprod/assets/plaques/` (un PNG par véhicule, et `plaques-demo.pdf` à imprimer, une plaque par page). Régénérer : `PREPROD=True python manage.py shell -c "from preprod.make_plates import main; main()"`. Les plaques suivent le format SIV (pas de I, O, U) : une plaque hors format n'est jamais acceptée par le scan.
- **PV fictifs** pour la lecture automatique : `preprod/assets/pv/`, régénérés à chaque reset (date du jour, kilométrage du véhicule). Tous marqués « SPÉCIMEN ». Favorables, sauf la contre-visite de KL-678-MN (lève le blocage) et le PV défavorable de BA-456-CD (crée un blocage). Le Renault Master DT-044-WJ se montre avec le vrai PV d'essai : `_bmad-output/test-artifacts/pv-ct/pdf-texte/01-favorable-mineures-2025.pdf`.
