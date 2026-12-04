(() => {
  'use strict';
  const TOKEN_KEY = 'rivoli:github-data-token:v1';
  const DIRTY_KEY = 'rivoli:github-data-dirty:v1';
  const SHA_KEY = 'rivoli:github-data-sha:v1';
  const PRELOAD_KEY = 'rivoli:pre-github-load:v1';
  const API = 'https://api.github.com/repos/nicolasxtbbm-sketch/rivoli-data/contents/data.json';
  const $ = selector => document.querySelector(selector);
  const dialog = $('#github-dialog');
  const status = $('#github-status');
  const main = $('main');
  let sha = null;
  let loaded = false;
  let saving = false;
  let loading = false;
  let pending = false;
  let timer = null;
  let baseline = null;
  let backupStarted = false;

  const setStatus = message => {
    status.textContent = message;
    const badge = $('#github-save-status');
    if (badge) {
      const ready = /^(Données chargées|Enregistré)/.test(message);
      const busy = /^(Chargement|Enregistrement|Reprise)/.test(message);
      badge.textContent = ready ? '✓' : busy ? '⌛' : '!';
      badge.dataset.state = ready ? 'ready' : busy ? 'busy' : 'error';
      badge.title = message;
      badge.setAttribute('aria-label', message);
    }
  };
  const publishLocal = document.createElement('button');
  publishLocal.type = 'button';
  publishLocal.className = 'secondary-button';
  publishLocal.textContent = 'Remplacer GitHub par la copie de cet appareil';
  publishLocal.hidden = true;
  const useCloud = document.createElement('button');
  useCloud.type = 'button';
  useCloud.className = 'secondary-button';
  useCloud.textContent = 'Charger la copie GitHub';
  useCloud.hidden = true;
  dialog.querySelector('.modal-actions').append(publishLocal, useCloud);

  function showConflict() {
    loaded = false;
    main.inert = false;
    publishLocal.hidden = false;
    useCloud.hidden = false;
    setStatus('Conflit : cet appareil et GitHub ont des modifications différentes.');
    showSettings();
  }

  const showSettings = () => { if (!dialog.open) dialog.showModal(); };
  const authHeaders = () => ({
    Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ''}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  });
  const decode = base64 => {
    const binary = atob(base64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
  };
  const encode = text => {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  };
  async function fetchData() {
    const response = await fetch(API, { headers: authHeaders(), cache: 'no-store' });
    if (response.status === 401 || response.status === 403) throw new Error('Jeton invalide, expiré ou sans accès au dépôt privé.');
    if (response.status === 404) throw new Error('data.json est introuvable dans le dépôt privé. Aucune copie vide ne sera créée.');
    if (!response.ok) throw new Error(`Lecture GitHub impossible (${response.status}).`);
    const file = await response.json();
    if (!file.sha || typeof file.content !== 'string') throw new Error('Réponse GitHub incomplète.');
    const raw = decode(file.content);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.routines)) throw new Error('Le JSON GitHub ne ressemble pas aux données Rivoli.');
    return { sha: file.sha, raw, parsed };
  }
  async function load({ preferCloud = false } = {}) {
    if (loading || saving || publishLocal.disabled) return;
    if (!localStorage.getItem(TOKEN_KEY)) { showSettings(); setStatus('Connexion GitHub requise.'); return; }
    loading = true;
    setStatus('Chargement depuis GitHub…');
    try {
      const file = await fetchData();
      if (!preferCloud && localStorage.getItem(DIRTY_KEY) === '1') {
        const previousSha = localStorage.getItem(SHA_KEY);
        if (previousSha !== file.sha) {
          showConflict();
          return;
        }
        sha = file.sha;
        baseline = JSON.stringify(file.parsed);
        loaded = true;
        main.inert = false;
        dialog.close();
        setStatus('Reprise des changements locaux…');
        await save();
        window.dispatchEvent(new Event('rivoli:sync-ready'));
        if (!backupStarted) { backupStarted = true; window.EnAvantApp.startRemoteBackup(); }
        return;
      }
      const current = localStorage.getItem('mes-points:data:v1');
      if (current && current !== file.raw) {
        if (preferCloud) localStorage.setItem(PRELOAD_KEY, current);
        else try { localStorage.setItem(PRELOAD_KEY, current); } catch { /* Best effort for ordinary reloads. */ }
      }
      window.EnAvantApp.replaceData(file.parsed, { sync: false });
      sha = file.sha;
      baseline = JSON.stringify(window.EnAvantApp.getData());
      localStorage.setItem(SHA_KEY, sha);
      localStorage.removeItem(DIRTY_KEY);
      publishLocal.hidden = true;
      useCloud.hidden = true;
      loaded = true;
      main.inert = false;
      setStatus('Données chargées · GitHub');
      dialog.close();
      window.dispatchEvent(new Event('rivoli:sync-ready'));
      if (!backupStarted) { backupStarted = true; window.EnAvantApp.startRemoteBackup(); }
    } catch (error) {
      setStatus(navigator.onLine ? error.message : 'Hors ligne : données GitHub indisponibles.');
      showSettings();
    } finally {
      loading = false;
    }
  }
  async function save({ overwrite = false } = {}) {
    if (!loaded || !sha || saving) { pending = pending || saving; return; }
    const snapshot = window.EnAvantApp.getData();
    const serial = JSON.stringify(snapshot);
    if (!overwrite && serial === baseline) { localStorage.removeItem(DIRTY_KEY); return; }
    saving = true;
    setStatus('Enregistrement…');
    try {
      const response = await fetch(API, {
        method: 'PUT',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Update Rivoli data', content: encode(JSON.stringify(snapshot, null, 2) + '\n'), sha })
      });
      if (response.status === 409 || response.status === 422) {
        showConflict();
        return;
      }
      if (response.status === 401 || response.status === 403) throw new Error('Jeton expiré ou accès refusé. Ouvre les réglages GitHub.');
      if (!response.ok) throw new Error(`Enregistrement impossible (${response.status}).`);
      const result = await response.json();
      if (!result.content?.sha) throw new Error('GitHub n’a pas confirmé le nouveau commit.');
      sha = result.content.sha;
      localStorage.setItem(SHA_KEY, sha);
      baseline = serial;
      if (JSON.stringify(window.EnAvantApp.getData()) === serial) {
        localStorage.removeItem(DIRTY_KEY);
        publishLocal.hidden = true;
        useCloud.hidden = true;
        setStatus('Enregistré · GitHub');
      } else {
        pending = true;
      }
    } catch (error) {
      setStatus(navigator.onLine ? error.message : 'Hors ligne : modification conservée sur cet appareil.');
      if (overwrite) loaded = false;
      else if (loaded) timer = setTimeout(save, 15000);
    } finally {
      saving = false;
      if (pending && loaded) { pending = false; queueSave(); }
    }
  }
  useCloud.addEventListener('click', () => {
    if (loading || saving || publishLocal.disabled) return;
    if (confirm('Remplacer les données de cet appareil par la copie GitHub ? Une copie de secours locale sera conservée.')) {
      load({ preferCloud: true });
    }
  });
  publishLocal.addEventListener('click', async () => {
    if (loading || saving || publishLocal.disabled || localStorage.getItem(DIRTY_KEY) !== '1') return;
    if (!confirm('Publier la copie de cet appareil comme version principale ? La version précédente restera dans l’historique GitHub.')) return;
    publishLocal.disabled = true;
    try {
      const file = await fetchData();
      sha = file.sha;
      pending = false;
      clearTimeout(timer);
      loaded = true;
      await save({ overwrite: true });
    } catch (error) {
      setStatus(error.message);
    } finally {
      publishLocal.disabled = false;
    }
  });
  function queueSave() { setStatus('Enregistrement en attente…'); clearTimeout(timer); timer = setTimeout(save, 1200); }
  function connect() {
    if (loading || saving || publishLocal.disabled) return;
    const token = $('#github-token').value.trim();
    if (token) localStorage.setItem(TOKEN_KEY, token);
    $('#github-token').value = '';
    load();
  }
  $('#github-connect').addEventListener('click', connect);
  $('#github-token').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); connect(); } });
  $('#github-forget').addEventListener('click', () => {
    if (loading || saving || publishLocal.disabled) return;
    localStorage.removeItem(TOKEN_KEY);
    $('#github-token').value = '';
    loaded = false;
    sha = null;
    main.inert = true;
    setStatus('Jeton oublié sur cet appareil.');
  });
  $('#drive-import-button').textContent = 'GitHub';
  $('#drive-import-button').addEventListener('click', () => { showSettings(); });
  $('#drive-export-button').title = 'Recharger depuis GitHub';
  $('#drive-export-button').addEventListener('click', () => {
    if (loaded && JSON.stringify(window.EnAvantApp.getData()) !== baseline && !confirm('Des changements locaux ne sont pas encore enregistrés. Les abandonner et recharger GitHub ?')) return;
    load();
  });
  window.addEventListener('enavant:local-save', () => { localStorage.setItem(DIRTY_KEY, '1'); if (loaded) queueSave(); });
  window.addEventListener('online', () => { if (loaded && localStorage.getItem(DIRTY_KEY) === '1') queueSave(); });

  document.addEventListener('click', async event => {
    const link = event.target.closest('a[href]');
    if (!link || link.target || link.hasAttribute('download') || event.defaultPrevented ||
        event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const url = new URL(link.href);
    const leavesPage = url.pathname !== location.pathname || url.search !== location.search;
    if (url.origin !== location.origin || !leavesPage || localStorage.getItem(DIRTY_KEY) !== '1') return;
    event.preventDefault();
    const deadline = Date.now() + 8000;
    while (saving && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    if (loaded && !saving && localStorage.getItem(DIRTY_KEY) === '1') {
      clearTimeout(timer);
      await save();
    }
    if (localStorage.getItem(DIRTY_KEY) === '1') {
      showSettings();
      return;
    }
    location.assign(url.href);
  });

  const revolutButton = document.createElement('button');
  revolutButton.type = 'button';
  revolutButton.className = 'secondary-button';
  revolutButton.textContent = 'Synchroniser les banques';
  const revolutDetails = document.createElement('details');
  const revolutSummary = document.createElement('summary');
  revolutSummary.textContent = 'Opérations Revolut';
  const revolutList = document.createElement('ul');
  const revolutStatus = document.createElement('p');
  revolutStatus.setAttribute('role', 'status');
  revolutDetails.append(revolutSummary, revolutStatus, revolutList);
  const accounting = $('#accounting-heading').closest('section');
  accounting.append(revolutButton, revolutDetails);

  const dataRepoApi = API.replace('/contents/data.json', '');
  async function readRevolutFeed(bank = 'revolut') {
    const response = await fetch(dataRepoApi + '/contents/' + bank + '-feed.json', {
      headers: authHeaders(), cache: 'no-store'
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Lecture du pointage Revolut impossible.');
    const {sha, content} = await response.json();
    const feed = JSON.parse(decode(content));
    if (feed.format !== 'rivoli-revolut-v1' || !Array.isArray(feed.movements)) {
      throw new Error('Pointage Revolut invalide.');
    }
    return {sha, feed};
  }
  async function showRevolutFeed(feed) {
    const postal = await readRevolutFeed('lbp');
    const euros = new Intl.NumberFormat('fr-FR', {style: 'currency', currency: 'EUR'});
    revolutSummary.textContent = feed.balance
      ? 'Revolut au ' + feed.balance.date + ' · ' + euros.format(feed.balance.cents / 100)
      : 'Opérations Revolut';
    if (postal?.feed.balance) revolutSummary.textContent += ' · La Banque Postale au ' +
      postal.feed.balance.date + ' · ' + euros.format(postal.feed.balance.cents / 100);
    const lines = [...feed.movements.map(line => ({...line, bank: 'Revolut'})),
      ...(postal?.feed.movements || []).map(line => ({...line, bank: 'La Banque Postale'}))]
      .sort((a, b) => b.date.localeCompare(a.date));
    revolutList.replaceChildren(...lines.map(line => {
      const row = document.createElement('li');
      row.textContent = line.bank + ' · ' + line.date + ' · ' + euros.format(line.cents / 100) + ' · ' + line.reason +
        (line.status === 'PDNG' ? ' · En attente' : '');
      return row;
    }));
  }
  revolutDetails.addEventListener('toggle', async () => {
    if (!revolutDetails.open || revolutButton.disabled) return;
    try {
      const result = await readRevolutFeed();
      if (result) await showRevolutFeed(result.feed);
      revolutStatus.textContent = result ? '' : 'Lance une synchronisation pour charger les opérations.';
    } catch (error) {
      revolutStatus.textContent = error.message;
    }
  });
  revolutButton.addEventListener('click', async () => {
    revolutButton.disabled = true;
    revolutDetails.open = true;
    revolutStatus.textContent = 'Synchronisation bancaire en cours…';
    try {
      const before = await readRevolutFeed();
      const response = await fetch(dataRepoApi + '/actions/workflows/revolut.yml/dispatches', {
        method: 'POST',
        headers: {...authHeaders(), 'Content-Type': 'application/json'},
        body: JSON.stringify({ref: 'main'})
      });
      if ([401, 403, 404].includes(response.status)) {
        throw new Error('Vérifie que le jeton GitHub a accès à Actions en écriture sur rivoli-data.');
      }
      if (!response.ok) throw new Error('GitHub a refusé la synchronisation.');
      const run = response.status === 200 ? await response.json() : null;
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        const latest = await readRevolutFeed();
        if (latest && latest.sha !== before?.sha) {
          await showRevolutFeed(latest.feed);
          revolutStatus.textContent = 'Pointage bancaire actualisé.';
          return;
        }
        if (run?.workflow_run_id) {
          const check = await fetch(dataRepoApi + '/actions/runs/' + run.workflow_run_id, {headers: authHeaders()});
          if (check.ok) {
            const status = await check.json();
            if (status.status === 'completed' && status.conclusion !== 'success') {
              throw new Error('La synchronisation a échoué dans GitHub Actions.');
            }
          }
        }
      }
      revolutStatus.textContent = 'Pointage en attente. Consulte GitHub Actions pour suivre la synchronisation.';
    } catch (error) {
      revolutStatus.textContent = error.message;
    } finally {
      revolutButton.disabled = false;
    }
  });

  main.inert = true;
  load();
})();
