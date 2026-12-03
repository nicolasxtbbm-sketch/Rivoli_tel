# Rivoli

Rivoli est une application web personnelle de suivi des tâches, routines, argent et notes. Le dépôt actif est `Rivoli_tel`. `Points.html?lite=1` affiche la version Lite ; `Lite.html` y redirige.

## Déploiement

GitHub Pages sert l’application depuis la racine de `main`. Sur iPhone, ouvre l’adresse Pages dans Safari puis choisis **Partager → Sur l’écran d’accueil**. Sur Mac, ouvre la même adresse dans Chrome ou Safari.

Évite `file:///…/Points.html` pour le travail quotidien : le fichier local, GitHub Pages et un serveur local ont des stockages de navigateur séparés.

## Données et Google Drive

Chaque navigateur conserve une copie de travail locale. La version complète et Lite partagent cette copie sur le même domaine. Pour déplacer les données entre appareils, utilise **Import ↓** au début d’une session et **Export ↑** à la fin.

Au premier Export, Rivoli crée dans Mon Drive le dossier `Rivoli - sauvegardes` et le fichier maître `rivoli-master.json`. Avant chaque remplacement, il crée une archive datée. Si le fichier maître existe, l’app exige d’abord un Import réussi sur cet appareil et bloque l’Export si une copie plus récente a été détectée. Import remplace les données locales, mais conserve une copie de sécurité du navigateur.

La connexion utilise le client OAuth Web Google et l’autorisation Drive `drive.file`, limitée aux fichiers créés par Rivoli. Le navigateur peut demander une autorisation Google. Le client ID public est mémorisé séparément dans chaque navigateur. Ne publie jamais un client secret dans le dépôt.

### Configuration OAuth (une fois)

1. Dans [Google Cloud Console](https://console.cloud.google.com/), sélectionne ou crée un projet, puis active **Google Drive API**.
2. Dans **Google Auth Platform → Branding**, configure l’écran de consentement. Dans **Audience**, choisis **External** et ajoute `nicolas.xt.bbm@gmail.com` comme utilisateur de test si l’application est en mode test.
3. Dans **Clients**, crée un client OAuth de type **Web application**.
4. Ajoute comme origine JavaScript autorisée `https://nicolasxtbbm-sketch.github.io`. Pour tester un serveur local, ajoute aussi `http://localhost:8000`.
5. Copie le **Client ID** (suffixe `.apps.googleusercontent.com`) dans le champ affiché par Rivoli au premier clic sur Import ou Export. N’utilise pas le secret client.

Le dossier Drive est créé par l’application afin que l’accès restreint `drive.file` fonctionne sans donner à Rivoli accès à tout le Drive. Il n’est pas nécessaire de le créer ou de le partager manuellement.

## Développement local

Depuis ce dépôt, démarre un serveur HTTP statique :

```sh
python3 -m http.server 8000
```

Puis ouvre `http://localhost:8000/Points.html`. Ce domaine a son propre stockage. `file://` ne convient pas à la connexion OAuth Google.
