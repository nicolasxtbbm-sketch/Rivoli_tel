# Rivoli

Rivoli est une application web personnelle de suivi des tâches, routines, argent et notes. Le dépôt actif est `Rivoli_tel`. `Points.html?lite=1` affiche la version Lite ; `Lite.html` y redirige.

## Déploiement

GitHub Pages sert l’application depuis la racine de `main`. Sur iPhone, ouvre l’adresse Pages dans ton navigateur puis choisis **Partager → Sur l’écran d’accueil**. Sur Mac, ouvre la même adresse dans Chrome ou Safari.

Évite `file:///…/Points.html` pour le travail quotidien : le fichier local, GitHub Pages et un serveur local ont des stockages de navigateur séparés.

## Données privées GitHub

Le code est public dans `Rivoli_tel`. Le JSON personnel est dans le dépôt privé `nicolasxtbbm-sketch/rivoli-data`, fichier `data.json`. Aucun JSON ni jeton ne doit être ajouté à ce dépôt public.

À la première ouverture sur chaque appareil, colle dans Rivoli un jeton GitHub limité au seul dépôt privé, permission Contents en lecture et écriture. Rivoli charge le JSON au démarrage puis enregistre les modifications par commits. Le jeton reste dans le stockage local du navigateur ; le bouton « Oublier le jeton » l'efface.

GitHub refuse l'enregistrement si le fichier a changé depuis le chargement. Dans ce cas, les modifications restent affichées localement pour pouvoir être recopiées après rechargement. Une sauvegarde JSON manuelle reste disponible dans le menu de sauvegarde.

## Développement local

Depuis ce dépôt, démarre un serveur HTTP statique :

```sh
python3 -m http.server 8000
```

Puis ouvre `http://localhost:8000/Points.html`. Ce domaine a son propre stockage. Le dépôt privé GitHub reste la source des données lorsque tu testes localement.
