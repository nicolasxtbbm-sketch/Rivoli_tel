(() => {
  'use strict';
  const app = window.EnAvantApp;
  const root = document.querySelector('#rivoli-workspace');
  const capture = document.querySelector('#rivoli-capture-dialog');
  const editor = document.querySelector('#rivoli-edit-dialog');
  const inbox = document.querySelector('#rivoli-inbox');
  const page = new URLSearchParams(location.search);
  const projectsPage = page.get('page') === 'projets';
  const historyPage = page.get('page') === 'historique';
  const projectId = page.get('projet');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const id = () => crypto.randomUUID();
  const day = value => value ? new Date(value + 'T12:00:00').toLocaleDateString('fr-FR') : '';
  const points = value => Number(value).toLocaleString('fr-FR') + ' pts';
  const projectUrl = value => 'Points.html?page=projets&projet=' + encodeURIComponent(value);
  const isOpen = task => ['open', 'scheduled'].includes(task.status);
  const projects = () => app.workspaceData().projects || [];
  const drafts = () => app.workspaceData().drafts || [];
  const projectOptions = selected => '<option value="">Aucun projet</option>' +
    projects().map(p => '<option value="' + escape(p.id) + '"' +
      (selected === p.id ? ' selected' : '') + '>' + escape(p.name) + '</option>').join('');
  const button = (label, action, value = '') =>
    '<button type="button" class="secondary-button" data-work="' + action +
    '" data-id="' + escape(value) + '">' + label + '</button>';
  const list = (items, fallback) => items.length ? '<ul class="rivoli-list">' + items.join('') +
    '</ul>' : '<p class="rivoli-muted">' + fallback + '</p>';

  function edit(title, fields, submit, onSubmit) {
    document.querySelector('#rivoli-editor').innerHTML = '<h2>' + title + '</h2><form>' + fields +
      '<div class="modal-actions"><button type="submit" class="primary-button">' +
      submit + '</button></div></form>';
    const form = editor.querySelector('#rivoli-editor form');
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (onSubmit(new FormData(form)) !== false) editor.close();
    });
    if (!editor.open) editor.showModal();
  }

  function projectEditor(existing) {
    edit(existing ? 'Modifier le projet' : 'Nouveau projet',
      '<label class="edit-label">Nom<input name="name" required maxlength="100" value="' + escape(existing?.name) + '"></label>' +
      '<label class="edit-label">Résultat visé<textarea name="outcome" rows="3" maxlength="4000">' +
      escape(existing?.outcome) + '</textarea></label>',
      'Enregistrer', fields => {
        const name = fields.get('name').trim();
        if (!name) return false;
        const outcome = fields.get('outcome').trim();
        app.updateWorkspace(data => {
          data.projects ||= [];
          if (existing) {
            const project = data.projects.find(p => p.id === existing.id);
            if (!project) return false;
            Object.assign(project, { name, outcome });
          } else data.projects.push({ id: id(), name, outcome, milestones: [], notes: [] });
        });
      });
  }

  function taskEditor(project, draft) {
    edit('Nouvelle tâche',
      '<label class="edit-label">Titre (30 caractères maximum)<input name="title" title="30 caractères maximum" required></label>' +
      '<label class="edit-label">Commentaire facultatif<textarea name="comment" rows="5">' +
      escape(draft?.text) + '</textarea></label>' +
      '<label class="edit-label">Projet<select name="project">' + projectOptions(project?.id) + '</select></label>' +
      '<div class="form-row"><label class="edit-label">Points<input name="points" type="number" ' + (draft ? '' : 'value="1" ') + 'min="0" max="10" step=".5" required></label>' +
      '<label class="edit-label">Échéance<input name="deadline" type="date"></label></div>' +
      '<label class="rivoli-check"><input name="today" type="checkbox"> Mettre dans Aujourd’hui</label>',
      'Créer la tâche', fields => {
        const title = fields.get('title').trim();
        const rawPoints = fields.get('points');
        const value = Number(rawPoints);
        if (!app.workspaceTaskTitleValid(title)) {
          app.workspaceNotify('Le titre doit contenir 1 à 30 caractères.');
          return false;
        }
        if (!rawPoints || !Number.isFinite(value) || value < 0 || value > 10 || !Number.isInteger(value * 2)) return false;
        app.updateWorkspace(data => {
          if (draft && !data.drafts?.some(item => item.id === draft.id && !item.archivedAt)) return false;
          const today = app.workspaceToday();
          data.tasks.push({
            id: id(), title, comment: fields.get('comment'), points: value, basePoints: value, pointsStartDate: today,
            createdAt: today, createdOrder: Date.now(), status: 'open', completedAt: null,
            projectId: fields.get('project') || null, deadline: fields.get('deadline') || null,
            programDate: fields.has('today') ? today : null, ...(draft ? { sourceDraftId: draft.id } : {})
          });
          if (draft) archive(data, draft.id);
        });
      });
  }

  function goalEditor(existing, week, project, carriedFrom) {
    const data = app.workspaceData();
    const available = data.tasks.filter(task => isOpen(task) || existing?.taskIds?.includes(task.id));
    const checks = available.length ? '<fieldset><legend>Tâches liées</legend><div class="rivoli-task-options">' +
      available.map(task => '<label class="rivoli-check"><input type="checkbox" name="task" value="' +
      escape(task.id) + '"' + (existing?.taskIds?.includes(task.id) ? ' checked' : '') +
      '> ' + escape(task.title) + '</label>').join('') + '</div></fieldset>' : '';
    edit(carriedFrom ? 'Reporter l’objectif' : existing ? 'Modifier l’objectif' : 'Nouvel objectif',
      '<label class="edit-label">Résultat à atteindre<input name="text" required maxlength="100" value="' +
      escape(existing?.text) + '"></label><label class="edit-label">Projet<select name="project">' +
      projectOptions(project?.id || existing?.projectId) + '</select></label>' + checks,
      carriedFrom ? 'Reporter cette semaine' : 'Enregistrer', fields => {
        const text = fields.get('text').trim();
        if (!text) return false;
        let saved = false;
        app.updateWorkspace(next => {
          const values = { text, projectId: fields.get('project') || null, taskIds: fields.getAll('task') };
          if (existing && !carriedFrom) {
            const goal = next.weeklyGoals.find(item => item.id === existing.id);
            if (!goal || goal.week !== week) return false;
            Object.assign(goal, values);
          } else {
            if (next.weeklyGoals.filter(goal => goal.week === week).length >= 5 ||
                (carriedFrom && next.weeklyGoals.some(goal => goal.carriedFrom === carriedFrom))) {
              app.workspaceNotify('Les cinq places sont prises ou cet objectif a déjà été reporté.');
              return false;
            }
            next.weeklyGoals.push({ ...values, id: id(), week, done: false, ...(carriedFrom ? { carriedFrom } : {}) });
          }
          saved = true;
        });
        return saved;
      });
  }

  function archive(data, draftId) {
    const item = data.drafts?.find(draft => draft.id === draftId && !draft.archivedAt);
    if (!item) return false;
    item.archivedAt = new Date().toISOString();
    return true;
  }

  function draftToProject(draft) {
    if (!projects().length) {
      app.workspaceNotify('Crée d’abord un projet dans l’espace Projets.');
      return;
    }
    edit('Ajouter au projet',
      '<label class="edit-label">Projet<select name="project" required>' + projectOptions() + '</select></label>',
      'Ajouter la note', fields => app.updateWorkspace(data => {
        const project = data.projects?.find(p => p.id === fields.get('project'));
        if (!project || !archive(data, draft.id)) return false;
        (project.notes ||= []).push({ id: id(), text: draft.text, date: app.workspaceToday(), kind: 'note' });
      }));
  }

  function renderInbox() {
    const active = drafts().filter(draft => !draft.archivedAt).slice().reverse();
    inbox.innerHTML = '<h3>Brouillons à traiter · ' + active.length + '</h3>' +
      list(active.map(draft => '<li><p class="rivoli-pre">' + escape(draft.text) + '</p><div class="rivoli-actions">' +
        button('Modifier', 'draft-edit', draft.id) + button('Créer une tâche', 'draft-task', draft.id) + button('Note de projet', 'draft-project', draft.id) +
        button('Vers le Journal', 'draft-journal', draft.id) + button('Archiver', 'draft-archive', draft.id) +
        '</div></li>'), 'Aucun brouillon à traiter.') +
      (drafts().some(draft => draft.archivedAt) ? '<details><summary>Brouillons archivés</summary>' +
        list(drafts().filter(draft => draft.archivedAt).slice().reverse().map(draft =>
          '<li><p class="rivoli-pre">' + escape(draft.text) + '</p>' +
          button('Remettre dans les brouillons', 'draft-restore', draft.id) + '</li>'), '') + '</details>' : '');
  }

  function renderReview(data, week) {
    const all = data.weeklyGoals;
    const current = all.filter(goal => goal.week === week);
    const achieved = current.filter(goal => goal.done).length;
    const carried = new Set(all.map(goal => goal.carriedFrom).filter(Boolean));
    const unresolved = all.filter(goal => goal.week < week && !goal.done && !goal.reviewDisposition && !carried.has(goal.id));
    const byWeek = [...new Set(all.filter(goal => goal.week < week).map(goal => goal.week))].sort().reverse();
    const past = byWeek.map(previous => {
      const award = app.workspaceAward(previous);
      return '<details><summary>Semaine du ' + day(previous) + ' · ' + points(award.total) + '</summary>' +
        list(award.goals.map(goal => '<li>' + escape(goal.text) + '<br><small>' +
          (goal.done ? '+3,5 pts' : carried.has(goal.id) ? 'Reporté' : goal.reviewDisposition ? 'Abandonné' : 'Non atteint') +
          '</small></li>'), '') + (award.bonus ? '<p>Bonus de la semaine inclus · +17,5 pts</p>' : '') + '</details>';
    }).join('');
    root.innerHTML = '<header class="rivoli-page-heading"><div><p class="eyebrow">Historique</p><h1>Revue de semaine</h1></div>' +
      button('Nouvel objectif', 'new-goal') + '</header><p class="rivoli-muted">+3,5 pts par résultat atteint. ' +
      '+17,5 pts de bonus lorsque les cinq sont atteints. Les gains sont comptés à la fin de la semaine.</p>' +
      '<div class="rivoli-work-grid"><section><h2>Cette semaine</h2><p>' + achieved + ' / ' + current.length +
      ' atteints · ' + points(achieved * 3.5 + (achieved === 5 ? 17.5 : 0)) + ' provisoires</p>' +
      list(current.map(goal => {
        const project = projects().find(p => p.id === goal.projectId);
        const linked = data.tasks.filter(task => goal.taskIds?.includes(task.id) && task.status !== 'deleted');
        return '<li><strong>' + escape(goal.text) + '</strong><div class="rivoli-muted">' +
          (project ? '<a href="' + projectUrl(project.id) + '">' + escape(project.name) + '</a> · ' : '') +
          linked.filter(task => task.status === 'done').length + ' / ' + linked.length + ' tâches terminées</div>' +
          '<div class="rivoli-actions">' + button(goal.done ? 'Rouvrir' : 'Marquer atteint', 'toggle-goal', goal.id) +
          button('Modifier', 'edit-goal', goal.id) + button('Supprimer', 'delete-goal', goal.id) + '</div></li>';
      }), 'Aucun engagement pour cette semaine.') + '</section><section><h2>Décisions de report</h2>' +
      list(unresolved.map(goal => '<li>' + escape(goal.text) + '<br><small>Semaine du ' + day(goal.week) +
        '</small><div class="rivoli-actions">' + button('Reporter ou reformuler', 'carry-goal', goal.id) +
        button('Abandonner', 'drop-goal', goal.id) + '</div></li>'), 'Aucun objectif à arbitrer.') +
      '<h2>Semaines précédentes</h2>' + (past || '<p class="rivoli-muted">Aucune semaine passée.</p>') +
      '</section></div><div class="rivoli-actions"><a href="Points.html?lite=0#widget-journal">Journal</a>' +
      '<a href="Points.html?lite=0#widget-routines">Routines</a><a href="#widget-history">Historique détaillé</a></div>';
  }

  function renderProjects(data, week) {
    const project = projects().find(p => p.id === projectId);
    if (!project) {
      root.innerHTML = '<header class="rivoli-page-heading"><div><p class="eyebrow">Rivoli</p><h1>Projets</h1></div>' +
        button('Nouveau projet', 'new-project') + '</header>' +
        list(projects().map(p => '<li><a class="rivoli-project-link" href="' + projectUrl(p.id) + '">' +
          escape(p.name) + '</a><p class="rivoli-pre rivoli-muted">' + escape(p.outcome) + '</p></li>'),
        projectId ? 'Ce projet est introuvable sur cet appareil.' : 'Crée un projet pour lui donner un espace de travail.');
      return;
    }
    const tasks = data.tasks.filter(task => task.projectId === project.id && !['deleted', 'abandoned'].includes(task.status));
    const open = tasks.filter(isOpen);
    const next = open.find(task => task.id === project.nextTaskId);
    const milestones = (project.milestones || []).slice().sort((a, b) => a.date.localeCompare(b.date));
    const nearest = milestones.find(item => !item.done);
    const goals = data.weeklyGoals.filter(goal => goal.projectId === project.id)
      .sort((a, b) => b.week.localeCompare(a.week));
    root.innerHTML = '<a href="Points.html?page=projets">‹ Tous les projets</a>' +
      '<header class="rivoli-page-heading"><div><p class="eyebrow">Projet</p><h1>' + escape(project.name) +
      '</h1></div><div class="rivoli-actions">' + button('Modifier', 'edit-project', project.id) +
      button('Se concentrer', 'focus') + '</div></header>' +
      '<p class="rivoli-pre">' + escape(project.outcome || 'Précise le résultat visé dans les réglages du projet.') + '</p>' +
      '<div class="rivoli-focus-summary"><div><small>Prochaine action</small><strong>' +
      escape(next?.title || 'À choisir dans les tâches') + '</strong></div><div><small>Prochain jalon</small><strong>' +
      (nearest ? escape(nearest.title) + ' · ' + day(nearest.date) : 'Aucun jalon prévu') + '</strong></div></div>' +
      '<div class="rivoli-work-grid"><section><div class="rivoli-page-heading"><h2>Tâches</h2>' +
      button('Ajouter', 'new-task', project.id) + '</div>' +
      list(tasks.map(task => '<li><button type="button" class="task-title-link" data-task-detail="' + escape(task.id) + '">' +
        escape(task.title) + '</button><div class="rivoli-muted">' +
        points(task.status === 'done' ? task.creditedPoints : task.frozenPoints ?? task.basePoints ?? task.points) +
        (task.deadline ? ' · Échéance ' + day(task.deadline) : '') +
        ((task.scheduledAt || task.programDate) ? ' · Prévue le ' + day(task.scheduledAt || task.programDate) : '') +
        (task.status === 'done' ? ' · Terminée' : '') + '</div>' + (isOpen(task) ? '<div class="rivoli-actions">' +
        button('Terminer', 'complete-task', task.id) +
        (task.id === next?.id ? '' : button('Prochaine action', 'next-task', task.id)) +
        button('Mettre dans Aujourd’hui', 'today-task', task.id) +
        button('Échéance ou créneau', 'schedule-task', task.id) + '</div>' : '') + '</li>'),
      'Aucune tâche dans ce projet.') +
      '<div class="rivoli-page-heading"><h2>Objectifs liés</h2>' + button('Ajouter', 'new-goal', project.id) +
      '</div>' + list(goals.map(goal => '<li>' + escape(goal.text) + '<br><small>' +
        (goal.week === week ? 'Cette semaine' : 'Semaine du ' + day(goal.week)) +
        (goal.done ? ' · Atteint' : '') + '</small></li>'), 'Aucun objectif lié.') +
      '</section><section><div class="rivoli-page-heading"><h2>Jalons</h2>' +
      button('Ajouter', 'new-milestone', project.id) + '</div>' +
      list(milestones.map(item => '<li>' + escape(item.title) + ' · ' + day(item.date) + '<div class="rivoli-actions">' +
        button(item.done ? 'Rouvrir' : 'Marquer atteint', 'toggle-milestone', item.id) + '</div></li>'), 'Aucun jalon.') +
      '<div class="rivoli-page-heading"><h2>Notes et décisions</h2>' + button('Ajouter', 'new-project-note', project.id) +
      '</div>' + list((project.notes || []).slice().reverse().map(note => '<li><small>' + day(note.date) +
        ' · ' + (note.kind === 'decision' ? 'Décision' : 'Note') + '</small><p class="rivoli-pre">' +
        escape(note.text) + '</p></li>'), 'Aucune note ou décision.') + '</section></div>';
  }

  function render() {
    const data = app.workspaceData();
    const week = app.workspaceWeek();
    renderInbox();
    if (!historyPage && !projectsPage && root.parentElement.matches('main')) {
      root.parentElement.before(root);
      root.classList.add('rivoli-today');
    }
    if (historyPage) renderReview(data, week);
    else if (projectsPage) renderProjects(data, week);
    else {
      const goals = data.weeklyGoals.filter(goal => goal.week === week);
      const next = goals.find(goal => !goal.done);
      const pending = drafts().filter(draft => !draft.archivedAt).length;
      root.innerHTML = '<div class="rivoli-page-heading"><h2>Aujourd’hui</h2><div class="rivoli-actions">' +
        '<a href="#widget-program">Tâches du jour</a><a href="Compta.html">Compta</a>' +
        button('Brouillons' + (pending ? ' · ' + pending : ''), 'inbox') + '</div></div>' +
        '<p><a href="Points.html?page=historique">Objectifs de la semaine</a> · ' +
        (next ? escape(next.text) : goals.length ? 'Tous atteints' : 'À définir') + '</p>';
    }
    const focused = document.documentElement.classList.contains('rivoli-focus');
    const focusButton = root.querySelector('[data-work="focus"]');
    if (focusButton) {
      focusButton.textContent = focused ? 'Quitter la concentration' : 'Se concentrer';
      focusButton.setAttribute('aria-pressed', String(focused));
    }
  }

  function scheduleEditor(task) {
    const defaultDate = task.scheduledAt || task.programDate || app.workspaceToday();
    edit('Échéance ou créneau',
      '<label class="edit-label">Échéance de la tâche<input name="deadline" type="date" value="' +
      escape(task.deadline) + '"></label><label class="edit-label">Jour de travail dans Rivoli<input ' +
      'name="planned" type="date" value="' + escape(task.scheduledAt || task.programDate || '') + '"></label>' +
      '<p><a target="_blank" rel="noopener noreferrer" href="https://calendar.google.com/calendar/u/0/r/day/' +
      escape(defaultDate.replaceAll('-', '/')) + '">Ouvrir cette journée dans Google Agenda ↗</a></p>',
      'Enregistrer', fields => app.updateWorkspace(data => {
        const item = data.tasks.find(t => t.id === task.id && isOpen(t));
        if (!item) return false;
        item.deadline = fields.get('deadline') || null;
        item.status = 'open';
        item.scheduledAt = null;
        item.programDate = fields.get('planned') || null;
      }));
  }

  function addProjectItem(project, kind) {
    const milestone = kind === 'milestone';
    edit(milestone ? 'Nouveau jalon' : 'Note ou décision',
      (milestone ? '<label class="edit-label">Jalon<input name="text" required maxlength="160"></label>' +
        '<label class="edit-label">Date<input type="date" name="date" required></label>' :
        '<label class="edit-label">Type<select name="kind"><option value="note">Note</option>' +
        '<option value="decision">Décision</option></select></label>' +
        '<label class="edit-label">Texte<textarea name="text" required rows="5" maxlength="16000"></textarea></label>'),
      'Ajouter', fields => {
        const value = fields.get('text').trim();
        if (!value) return false;
        app.updateWorkspace(data => {
          const item = data.projects?.find(p => p.id === project.id);
          if (!item) return false;
          if (milestone) (item.milestones ||= []).push({ id: id(), title: value, date: fields.get('date'), done: false });
          else (item.notes ||= []).push({ id: id(), text: value, date: app.workspaceToday(), kind: fields.get('kind') });
        });
      });
  }

  const actions = {
    inbox: () => { if (!capture.open) capture.showModal(); },
    'new-project': () => projectEditor(),
    'edit-project': ({ project }) => project && projectEditor(project),
    'new-task': ({ project }) => taskEditor(project),
    'new-goal': ({ project, week }) => goalEditor(null, week, project),
    'edit-goal': ({ goal, week }) => goal?.week === week && goalEditor(goal, week),
    'carry-goal': ({ goal, week }) => goal && goalEditor(goal, week, null, goal.id),
    'toggle-goal': ({ key, week }) => app.updateWorkspace(data => {
      const current = data.weeklyGoals.find(goal => goal.id === key && goal.week === week);
      if (!current) return false;
      current.done = !current.done;
    }),
    'delete-goal': ({ key, week }) => {
      if (!confirm('Supprimer cet objectif de cette semaine ?')) return;
      app.updateWorkspace(data => {
        data.weeklyGoals = data.weeklyGoals.filter(goal => goal.id !== key || goal.week !== week);
      });
    },
    'drop-goal': ({ key, week }) => app.updateWorkspace(data => {
      const past = data.weeklyGoals.find(goal => goal.id === key && goal.week < week && !goal.done);
      if (!past) return false;
      past.reviewDisposition = 'abandoned';
    }),
    'new-milestone': ({ project }) => project && addProjectItem(project, 'milestone'),
    'new-project-note': ({ project }) => project && addProjectItem(project, 'note'),
    'toggle-milestone': ({ key }) => app.updateWorkspace(data => {
      const item = data.projects?.find(project => project.id === projectId)?.milestones?.find(item => item.id === key);
      if (!item) return false;
      item.done = !item.done;
    }),
    'next-task': ({ key }) => app.updateWorkspace(data => {
      const project = data.projects?.find(project => project.id === projectId);
      if (!project || !data.tasks.some(task => task.id === key && task.projectId === project.id && isOpen(task))) return false;
      project.nextTaskId = key;
    }),
    'today-task': ({ key }) => app.updateWorkspace(data => {
      const task = data.tasks.find(task => task.id === key && isOpen(task));
      if (!task) return false;
      task.status = 'open';
      task.scheduledAt = null;
      task.programDate = app.workspaceToday();
      app.workspaceNotify('Tâche ajoutée à Aujourd’hui.');
    }),
    'schedule-task': ({ task }) => task && scheduleEditor(task),
    'complete-task': ({ key }) => app.completeWorkspaceTask(key),
    'draft-edit': ({ draft }) => draft && edit('Modifier le brouillon',
      '<label class="edit-label">Texte<textarea name="text" rows="6" required maxlength="16000">' +
      escape(draft.text) + '</textarea></label>', 'Enregistrer', fields => {
        const value = fields.get('text').trim();
        if (!value) return false;
        app.updateWorkspace(data => {
          const item = data.drafts?.find(draftItem => draftItem.id === draft.id && !draftItem.archivedAt);
          if (!item) return false;
          item.text = value;
        });
      }),
    'draft-task': ({ draft }) => draft && taskEditor(null, draft),
    'draft-project': ({ draft }) => draft && draftToProject(draft),
    'draft-archive': ({ key }) => app.updateWorkspace(data => archive(data, key)),
    'draft-restore': ({ key }) => app.updateWorkspace(data => {
      const item = data.drafts?.find(draft => draft.id === key);
      if (!item) return false;
      delete item.archivedAt;
    }),
    'draft-journal': ({ key, draft }) => draft && app.updateWorkspace(data => {
      if (!archive(data, key)) return false;
      data.journalNotes.push({
        id: id(), text: draft.text, createdAt: new Date().toISOString(),
        day: app.workspaceToday(), timeLabel: '', sourceDraftId: key
      });
    }),
    focus: () => {
      document.documentElement.classList.toggle('rivoli-focus');
      render();
      root.querySelector('[data-work="focus"]').focus();
    }
  };

  document.addEventListener('click', event => {
    const target = event.target.closest('[data-work], [data-capture]');
    if (!target || document.querySelector('main').inert) return;
    if (target.hasAttribute('data-capture')) {
      actions.inbox();
      return;
    }
    const key = target.dataset.id;
    const data = app.workspaceData();
    actions[target.dataset.work]?.({
      key, week: app.workspaceWeek(),
      project: projects().find(project => project.id === key),
      goal: data.weeklyGoals.find(goal => goal.id === key),
      task: data.tasks.find(task => task.id === key),
      draft: drafts().find(draft => draft.id === key && !draft.archivedAt)
    });
  });
  document.querySelector('#rivoli-capture-form').addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const raw = values.get('text');
    const entries = (values.has('split') ? raw.split(/\r?\n/) : [raw]).map(value => value.trim()).filter(Boolean);
    if (!entries.length) return;
    app.updateWorkspace(data => {
      data.drafts ||= [];
      for (const text of entries) data.drafts.push({ id: id(), text, createdAt: new Date().toISOString() });
    });
    form.reset();
    capture.close();
    app.workspaceNotify(entries.length > 1 ? 'Brouillons enregistrés.' : 'Brouillon enregistré.');
  });
  window.addEventListener('rivoli:render', render);
  window.addEventListener('rivoli:sync-ready', () => {
    if (page.has('capture')) {
      page.delete('capture');
      const query = page.toString();
      history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + location.hash);
      actions.inbox();
    }
  });
  render();
})();
