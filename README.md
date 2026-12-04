# FinAll 2026 – Finance for All

Hackathon ESPRIT Career Center × INCEPTUM, 4-6 décembre 2026.

## Stack
React (Vite) · Node/Express · MySQL · Docker

## Démarrage (chaque coéquipier)
```bash
git clone <URL_DU_REPO> && cd finall-team
cp .env.example .env          # puis remplir
docker compose up -d          # MySQL
cd backend && npm install && npm run dev
cd ../frontend && npm install && npm run dev
```
Front : http://localhost:5173 · API : http://localhost:5000/api/health

## Règles Git : Pull → Branch → Commit → Push → PR
```bash
git pull origin main
git checkout -b feature/nom
git add . && git commit -m "message clair"
git push origin feature/nom   # puis Pull Request sur GitHub
```
- Une branche par fonctionnalité, `main` reste fonctionnel
- Petits commits fréquents
- Chacun son périmètre (frontend / backend / ai)
- Jamais de `.env` dans Git

## Règlement (rappel)
- Leader unique du 4 au 6 déc. ; leader présent à chaque checkpoint
- Code source partagé intégralement, pas de copie d'autres équipes
- Interdit de vendre ou négocier commercialement la solution
- Pitch devant le jury obligatoire (dim. 9h30-12h)
