(() => {
  'use strict';
  const CLIENT_KEY = 'rivoli:google-drive-client-id:v1';
  const FOLDER_KEY = 'rivoli:google-drive-folder-id:v1';
  const LAST_FILE_KEY = 'rivoli:google-drive-file:v1';
  const LOCAL_SAFETY_KEY = 'rivoli:before-drive-replace:v1';
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const FOLDER_NAME = 'Rivoli - sauvegardes';
  const MASTER_NAME = 'rivoli-master.json';
  const $ = (selector) => document.querySelector(selector);
  let accessToken = '';
  let tokenExpiresAt = 0;
  let busy = false;

  function status(message, error = false) {
    const node = $('#drive-status');
    if (!node) return;
    node.textContent = message;
    node.dataset.state = error ? 'error' : 'active';
  }

  function clientId() {
    return ($('#drive-client-id')?.value || localStorage.getItem(CLIENT_KEY) || '').trim();
  }

  function requireClientId() {
    const id = clientId();
    if (!id || !/\.apps\.googleusercontent\.com$/.test(id)) {
      $('#drive-dialog').showModal();
      status('Colle d’abord l’identifiant OAuth Web de Google Cloud (il se termine par .apps.googleusercontent.com).', true);
      return false;
    }
    localStorage.setItem(CLIENT_KEY, id);
    return true;
  }

  function getToken() {
    if (accessToken && Date.now() < tokenExpiresAt - 60000) return Promise.resolve(accessToken);
    if (!window.google?.accounts?.oauth2) throw new Error('Le service de connexion Google n’est pas chargé. Recharge la page et réessaie.');
    return new Promise((resolve, reject) => {
      const tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: clientId(),
        scope: SCOPE,
        callback: (response) => {
          if (response.error || !response.access_token) {
            reject(new Error(response.error_description || response.error || 'Autorisation Google refusée.'));
            return;
          }
          accessToken = response.access_token;
          tokenExpiresAt = Date.now() + Number(response.expires_in || 3600) * 1000;
          resolve(accessToken);
        },
      });
      tokenClient.requestAccessToken({ prompt: '' });
    });
  }

  async function drive(path, options = {}) {
    const token = await getToken();
    const response = await fetch(`https://www.googleapis.com/drive/v3${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Google Drive (${response.status}) : ${body.slice(0, 250)}`);
    }
    if (response.status === 204) return null;
    return response.json();
  }

  async function ensureFolder() {
    let folderId = localStorage.getItem(FOLDER_KEY);
    if (folderId) {
      try {
        await drive(`/files/${encodeURIComponent(folderId)}?fields=id,name,trashed`);
        return folderId;
      } catch {
        localStorage.removeItem(FOLDER_KEY);
      }
    }
    const q = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const found = await drive(`/files?q=${q}&spaces=drive&fields=files(id,name,mimeType)&pageSize=100`);
    folderId = found.files?.[0]?.id;
    if (!folderId) {
      const created = await drive('/files?fields=id,name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
      });
      folderId = created.id;
    }
    localStorage.setItem(FOLDER_KEY, folderId);
    return folderId;
  }

  async function listFiles(folderId) {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const result = await drive(`/files?q=${q}&spaces=drive&orderBy=modifiedTime desc&fields=files(id,name,mimeType,modifiedTime,size)&pageSize=100`);
    return result.files || [];
  }

  async function archiveMaster(folderId, master) {
    const archiveName = `rivoli-archive-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    const token = await getToken();
    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(master.id)}/copy?fields=id,name,modifiedTime`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: archiveName, parents: [folderId] }),
    });
    if (!response.ok) throw new Error(`Impossible d’archiver l’ancien JSON (${response.status}).`);
    return response.json();
  }

  async function uploadJson(folderId, master, snapshot) {
    const metadata = master
      ? { name: MASTER_NAME }
      : { name: MASTER_NAME, mimeType: 'application/json', parents: [folderId] };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
    const token = await getToken();
    const url = master
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(master.id)}?uploadType=multipart&fields=id,name,modifiedTime`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime';
    const response = await fetch(url, { method: master ? 'PATCH' : 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    if (!response.ok) throw new Error(`Écriture du JSON dans Drive impossible (${response.status}).`);
    return response.json();
  }

  async function importFromDrive() {
    if (busy) return;
    if (!requireClientId()) return;
    busy = true;
    try {
      status('Connexion à Google Drive…');
      const folderId = await ensureFolder();
      const files = await listFiles(folderId);
      const master = files.find((file) => file.name === MASTER_NAME) || files.find((file) => file.name.endsWith('.json') && !file.name.startsWith('rivoli-archive-'));
      if (!master) {
        status(`Le dossier « ${FOLDER_NAME} » est prêt, mais il ne contient pas encore de JSON maître. Importe ton JSON local, puis clique Export pour l’initialiser.`, true);
        $('#drive-dialog').showModal();
        return;
      }
      status('Téléchargement de la dernière copie Drive…');
      const token = await getToken();
      const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(master.id)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error(`Lecture du JSON Drive impossible (${response.status}).`);
      const snapshot = await response.json();
      if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.tasks) || !Array.isArray(snapshot.routines)) throw new Error('Le fichier trouvé dans Drive ne ressemble pas à une sauvegarde Rivoli.');
      if (!confirm(`Charger la copie Drive du ${new Date(master.modifiedTime).toLocaleString('fr-FR')} et remplacer les données affichées ? Une copie de sécurité locale sera conservée.`)) return;
      localStorage.setItem(LOCAL_SAFETY_KEY, JSON.stringify({ savedAt: new Date().toISOString(), data: window.EnAvantApp.getData() }));
      window.EnAvantApp.replaceData(snapshot, { sync: false });
      localStorage.setItem(LAST_FILE_KEY, JSON.stringify({ id: master.id, modifiedTime: master.modifiedTime }));
      status(`Import réussi · JSON Drive mis à jour le ${new Date(master.modifiedTime).toLocaleString('fr-FR')}.`);
    } catch (error) {
      status(error.message || 'Import Drive impossible.', true);
      $('#drive-dialog').showModal();
    } finally { busy = false; }
  }

  async function exportToDrive() {
    if (busy) return;
    if (!requireClientId()) return;
    busy = true;
    try {
      status('Connexion à Google Drive…');
      const folderId = await ensureFolder();
      const files = await listFiles(folderId);
      const master = files.find((file) => file.name === MASTER_NAME) || null;
      if (master) {
        const last = JSON.parse(localStorage.getItem(LAST_FILE_KEY) || 'null');
        if (last?.id !== master.id || !last.modifiedTime) throw new Error('Un JSON maître existe déjà dans Drive. Fais Import sur cet appareil avant Export ; cela protège la copie récente contre un remplacement accidentel.');
        if (last.modifiedTime !== master.modifiedTime) throw new Error('Le JSON Drive a changé depuis le dernier Import. Fais Import avant Export pour éviter d’écraser une version plus récente.');
        if (!confirm('Remplacer le JSON maître dans Drive par les données de cet appareil ? Une archive datée de l’ancien fichier sera créée avant le remplacement.')) return;
        await archiveMaster(folderId, master);
      } else if (!confirm(`Créer le JSON maître dans le dossier « ${FOLDER_NAME} » à partir des données de cet appareil ?`)) return;
      status('Envoi du JSON et archivage…');
      const snapshot = { ...window.EnAvantApp.getData(), exportedAt: new Date().toISOString() };
      localStorage.setItem(LOCAL_SAFETY_KEY, JSON.stringify({ savedAt: new Date().toISOString(), data: snapshot }));
      const uploaded = await uploadJson(folderId, master, snapshot);
      localStorage.setItem(LAST_FILE_KEY, JSON.stringify({ id: uploaded.id, modifiedTime: uploaded.modifiedTime }));
      status(`Export réussi · JSON maître enregistré dans « ${FOLDER_NAME} » à ${new Date(uploaded.modifiedTime).toLocaleString('fr-FR')}.`);
    } catch (error) {
      status(error.message || 'Export Drive impossible.', true);
      $('#drive-dialog').showModal();
    } finally { busy = false; }
  }

  function openDriveDialog() {
    $('#drive-client-id').value = localStorage.getItem(CLIENT_KEY) || '';
    $('#drive-dialog').showModal();
  }

  $('#drive-import-button').addEventListener('click', () => clientId() ? importFromDrive() : openDriveDialog());
  $('#drive-export-button').addEventListener('click', () => clientId() ? exportToDrive() : openDriveDialog());
  $('#drive-client-id').addEventListener('change', () => localStorage.setItem(CLIENT_KEY, clientId()));
  $('#drive-import-dialog-button').addEventListener('click', importFromDrive);
  $('#drive-export-dialog-button').addEventListener('click', exportToDrive);
  window.RivoliDrive = { importFromDrive, exportToDrive };
})();
