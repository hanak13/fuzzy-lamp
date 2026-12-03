/**
 * Whiteboard Application - View Comments & Minimized Bottom-Right Comments Dock
 * static/js/comments.js
 *
 * Provides a persistent, real-time comment section for board views (both editors
 * and view-only viewers). Can be minimized so comments appear at the bottom-right
 * of the screen.
 */

(function (window) {
    'use strict';

    window.WhiteboardApp = window.WhiteboardApp || {};

    const STORAGE_KEY_MINIMIZED = 'whiteboard_comments_minimized';

    let comments = [];
    let currentBoardId = null;
    let isMinimized = true;
    let isSubmitting = false;
    let lastAddedId = null;

    function getActiveBoardId() {
        if (window.WhiteboardApp && window.WhiteboardApp.boards && typeof window.WhiteboardApp.boards.getActiveBoardId === 'function') {
            const bId = window.WhiteboardApp.boards.getActiveBoardId();
            if (bId) return bId;
        }
        return document.body.dataset.initialBoardId || 'board_main';
    }

    function getCurrentUserInfo() {
        const collabUser = window.WhiteboardApp && window.WhiteboardApp.collab && typeof window.WhiteboardApp.collab.getCurrentUser === 'function'
            ? window.WhiteboardApp.collab.getCurrentUser()
            : null;
        const authorInput = document.getElementById('comment-author-input');
        const typedName = authorInput ? authorInput.value.trim() : '';
        const storedName = localStorage.getItem('whiteboard_user_name') || '';

        const name = typedName || (collabUser && collabUser.name) || storedName || 'Viewer';
        const color = (collabUser && collabUser.color) || '#3b82f6';
        const role = (collabUser && collabUser.role === 'master') ? 'master' : 'guest';
        return { name, color, role };
    }

    function formatTime(unixSeconds) {
        if (!unixSeconds) return 'Just now';
        const diff = Math.floor(Date.now() / 1000) - unixSeconds;
        if (diff < 45) return 'Just now';
        if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}m ago`;
        const d = new Date(unixSeconds * 1000);
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    function getInitials(name) {
        const clean = (name || 'V').trim();
        if (!clean) return 'V';
        return clean
            .split(/\s+/)
            .map(w => w[0])
            .join('')
            .toUpperCase()
            .substring(0, 2);
    }

    function canDeleteComment(comment) {
        const collab = window.WhiteboardApp && window.WhiteboardApp.collab;
        if (collab && typeof collab.isMaster === 'function' && collab.isMaster()) {
            return true;
        }
        const info = getCurrentUserInfo();
        return comment && comment.author && info.name && comment.author.toLowerCase() === info.name.toLowerCase();
    }

    function syncAuthorInputFromUser() {
        const authorInput = document.getElementById('comment-author-input');
        if (!authorInput || document.activeElement === authorInput) return;
        const collabUser = window.WhiteboardApp && window.WhiteboardApp.collab && typeof window.WhiteboardApp.collab.getCurrentUser === 'function'
            ? window.WhiteboardApp.collab.getCurrentUser()
            : null;
        const savedName = localStorage.getItem('whiteboard_user_name') || '';
        const resolved = (collabUser && collabUser.name) || savedName || '';
        if (resolved && !authorInput.value.trim()) {
            authorInput.value = resolved;
        } else if (collabUser && collabUser.name && authorInput.dataset.autoSynced === '1') {
            authorInput.value = collabUser.name;
        }
        if (!authorInput.value.trim() && resolved) {
            authorInput.value = resolved;
            authorInput.dataset.autoSynced = '1';
        }
    }

    function updateDockPosition() {
        const dock = document.getElementById('comments-minimized-dock');
        if (!dock) return;

        const isViewOnly = document.body.classList.contains('view-only-mode');
        if (isViewOnly) {
            const teacherPill = document.getElementById('teacher-view-floating-indicator');
            const teacherVisible = teacherPill && !teacherPill.classList.contains('hidden') && teacherPill.style.display !== 'none';
            dock.style.bottom = teacherVisible ? '72px' : '20px';
            return;
        }

        const presenterBar = document.getElementById('fullscreen-presenter-bar');
        const presenterVisible = presenterBar &&
            !presenterBar.classList.contains('minimized-dock') &&
            presenterBar.style.display !== 'none';

        if (presenterVisible) {
            const rect = presenterBar.getBoundingClientRect();
            const overlapsBottomRight = rect.width > 0 && rect.right > (window.innerWidth - 340) && rect.bottom > (window.innerHeight - 180);
            if (overlapsBottomRight) {
                const offset = Math.max(76, Math.round(window.innerHeight - rect.top + 12));
                dock.style.bottom = `${offset}px`;
                return;
            }
        }

        const zoomWidget = document.getElementById('zoom-widget');
        const zoomVisible = zoomWidget && zoomWidget.style.display !== 'none';
        const restoreBottom = document.getElementById('btn-restore-bottom-dock');
        const restoreVisible = restoreBottom && !restoreBottom.classList.contains('hidden');

        dock.style.bottom = (zoomVisible || restoreVisible) ? '76px' : '20px';
    }

    function updateVisibilityState() {
        const panel = document.getElementById('comments-panel');
        const dock = document.getElementById('comments-minimized-dock');
        const topBtn = document.getElementById('btn-toggle-comments');

        if (panel) {
            panel.classList.toggle('hidden', isMinimized);
        }
        if (dock) {
            dock.classList.toggle('hidden', !isMinimized);
            updateDockPosition();
        }
        if (topBtn) {
            topBtn.classList.toggle('active', !isMinimized);
        }
    }

    function setMinimized(minimized, persist = true) {
        isMinimized = Boolean(minimized);
        if (persist) {
            localStorage.setItem(STORAGE_KEY_MINIMIZED, isMinimized ? 'true' : 'false');
        }
        updateVisibilityState();
        if (!isMinimized) {
            scrollListsToBottom();
            const input = document.getElementById('comment-input');
            if (input) setTimeout(() => input.focus(), 60);
        } else {
            scrollListsToBottom();
        }
    }

    function scrollListsToBottom() {
        const list = document.getElementById('comments-list');
        if (list) list.scrollTop = list.scrollHeight;
        const minList = document.getElementById('comments-min-list');
        if (minList) minList.scrollTop = minList.scrollHeight;
    }

    function renderComments() {
        const countStr = String(comments.length);
        const countPill = document.getElementById('comments-count-pill');
        const minCountPill = document.getElementById('comments-min-count');
        const topBadge = document.getElementById('comments-top-badge');
        const dock = document.getElementById('comments-minimized-dock');

        if (countPill) countPill.textContent = countStr;
        if (minCountPill) minCountPill.textContent = countStr;
        if (topBadge) {
            topBadge.textContent = countStr;
            topBadge.classList.toggle('hidden', comments.length === 0);
        }
        if (dock) {
            dock.classList.toggle('is-empty', comments.length === 0);
        }

        const list = document.getElementById('comments-list');
        if (list) {
            list.innerHTML = '';
            if (comments.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'comments-empty-state';
                const icon = document.createElement('div');
                icon.className = 'comments-empty-icon';
                icon.textContent = '💬';
                const msg = document.createElement('div');
                msg.textContent = 'No comments yet. Add feedback or notes for this view.';
                empty.appendChild(icon);
                empty.appendChild(msg);
                list.appendChild(empty);
            } else {
                comments.forEach(comment => {
                    const item = document.createElement('div');
                    item.className = 'comment-item';
                    item.dataset.commentId = String(comment.id);

                    const header = document.createElement('div');
                    header.className = 'comment-item-header';

                    const authorMeta = document.createElement('div');
                    authorMeta.className = 'comment-author-meta';

                    const avatar = document.createElement('span');
                    avatar.className = 'comment-avatar';
                    avatar.style.backgroundColor = comment.author_color || '#3b82f6';
                    avatar.textContent = getInitials(comment.author);

                    const authorName = document.createElement('span');
                    authorName.className = 'comment-author-name';
                    authorName.textContent = comment.author || 'Viewer';

                    authorMeta.appendChild(avatar);
                    authorMeta.appendChild(authorName);

                    if (comment.author_role === 'master') {
                        const roleTag = document.createElement('span');
                        roleTag.className = 'comment-role-tag';
                        roleTag.title = 'Master / Host';
                        roleTag.textContent = '👑';
                        authorMeta.appendChild(roleTag);
                    }

                    const right = document.createElement('div');
                    right.className = 'comment-item-right';

                    const timeEl = document.createElement('span');
                    timeEl.className = 'comment-time';
                    timeEl.textContent = formatTime(comment.created_at);
                    right.appendChild(timeEl);

                    if (canDeleteComment(comment)) {
                        const delBtn = document.createElement('button');
                        delBtn.type = 'button';
                        delBtn.className = 'comment-delete-btn';
                        delBtn.title = 'Delete comment';
                        delBtn.textContent = '×';
                        delBtn.addEventListener('click', (e) => {
                            e.stopPropagation();
                            CommentsModule.deleteComment(comment.id);
                        });
                        right.appendChild(delBtn);
                    }

                    header.appendChild(authorMeta);
                    header.appendChild(right);

                    const body = document.createElement('div');
                    body.className = 'comment-body';
                    body.textContent = comment.content || '';

                    item.appendChild(header);
                    item.appendChild(body);
                    list.appendChild(item);
                });
            }
        }

        const minList = document.getElementById('comments-min-list');
        if (minList) {
            minList.innerHTML = '';
            comments.forEach(comment => {
                const minItem = document.createElement('div');
                minItem.className = 'comment-min-item';
                if (lastAddedId && comment.id === lastAddedId) {
                    minItem.classList.add('is-new');
                }
                minItem.title = 'Click to open Comments section';
                minItem.addEventListener('click', () => setMinimized(false));

                const meta = document.createElement('div');
                meta.className = 'comment-min-meta';

                const authorWrap = document.createElement('span');
                authorWrap.className = 'comment-min-author';

                const dot = document.createElement('span');
                dot.className = 'comment-min-dot';
                dot.style.backgroundColor = comment.author_color || '#3b82f6';

                const nameSpan = document.createElement('span');
                nameSpan.textContent = (comment.author_role === 'master' ? '👑 ' : '') + (comment.author || 'Viewer');

                authorWrap.appendChild(dot);
                authorWrap.appendChild(nameSpan);

                const timeSpan = document.createElement('span');
                timeSpan.className = 'comment-min-time';
                timeSpan.textContent = formatTime(comment.created_at);

                meta.appendChild(authorWrap);
                meta.appendChild(timeSpan);

                const text = document.createElement('div');
                text.className = 'comment-min-text';
                text.textContent = comment.content || '';

                minItem.appendChild(meta);
                minItem.appendChild(text);
                minList.appendChild(minItem);
            });
        }

        lastAddedId = null;
        updateDockPosition();
        scrollListsToBottom();
    }

    const CommentsModule = {
        async loadComments(boardId) {
            currentBoardId = boardId || getActiveBoardId();
            if (!currentBoardId) return;
            try {
                const res = await fetch(`/api/boards/${encodeURIComponent(currentBoardId)}/comments`);
                if (!res.ok) return;
                const data = await res.json();
                comments = Array.isArray(data.comments) ? data.comments : [];
                renderComments();
            } catch (err) {
                console.warn('[Comments] Failed to load comments:', err);
            }
        },

        async addComment(content) {
            const clean = (content || '').trim();
            if (!clean || isSubmitting) return false;
            const boardId = currentBoardId || getActiveBoardId();
            if (!boardId) return false;

            const user = getCurrentUserInfo();
            if (user.name && user.name !== 'Viewer') {
                localStorage.setItem('whiteboard_user_name', user.name);
            }

            isSubmitting = true;
            const sendBtn = document.getElementById('btn-send-comment');
            if (sendBtn) sendBtn.disabled = true;

            try {
                const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/comments`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        content: clean,
                        author: user.name,
                        author_color: user.color,
                        author_role: user.role
                    })
                });
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    if (typeof window.showToast === 'function') {
                        window.showToast(err.detail || 'Could not post comment', 'warning');
                    }
                    return false;
                }
                const payload = await res.json();
                if (payload && payload.comment) {
                    CommentsModule.handleRemoteCommentAdded(payload.comment);
                }
                return true;
            } catch (err) {
                console.error('[Comments] Failed to post comment:', err);
                return false;
            } finally {
                isSubmitting = false;
                if (sendBtn) sendBtn.disabled = false;
            }
        },

        async deleteComment(commentId) {
            const boardId = currentBoardId || getActiveBoardId();
            if (!boardId || !commentId) return;
            try {
                const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/comments/${encodeURIComponent(commentId)}`, {
                    method: 'DELETE'
                });
                if (res.ok) {
                    CommentsModule.handleRemoteCommentDeleted(commentId);
                }
            } catch (err) {
                console.warn('[Comments] Failed to delete comment:', err);
            }
        },

        handleRemoteCommentAdded(comment) {
            if (!comment || !comment.id) return;
            if (comment.board_id && currentBoardId && comment.board_id !== currentBoardId) return;
            if (comments.some(c => c.id === comment.id)) return;
            comments.push(comment);
            comments.sort((a, b) => (a.id || 0) - (b.id || 0));
            lastAddedId = comment.id;
            renderComments();
        },

        handleRemoteCommentDeleted(commentId) {
            const numId = Number(commentId);
            const prevLen = comments.length;
            comments = comments.filter(c => Number(c.id) !== numId);
            if (comments.length !== prevLen) {
                renderComments();
            }
        },

        minimize() {
            setMinimized(true);
        },

        expand() {
            syncAuthorInputFromUser();
            setMinimized(false);
        },

        toggle() {
            if (isMinimized) {
                CommentsModule.expand();
            } else {
                CommentsModule.minimize();
            }
        },

        isMinimized() {
            return isMinimized;
        },

        updateDockPosition,
        syncAuthorInputFromUser,

        init() {
            const savedPref = localStorage.getItem(STORAGE_KEY_MINIMIZED);
            isMinimized = savedPref === null ? true : savedPref === 'true';

            const btnToggle = document.getElementById('btn-toggle-comments');
            if (btnToggle) {
                btnToggle.addEventListener('click', (e) => {
                    e.stopPropagation();
                    CommentsModule.toggle();
                });
            }

            const btnMinimize = document.getElementById('btn-minimize-comments');
            if (btnMinimize) {
                btnMinimize.addEventListener('click', (e) => {
                    e.stopPropagation();
                    CommentsModule.minimize();
                });
            }

            const btnExpand = document.getElementById('btn-expand-comments');
            if (btnExpand) {
                btnExpand.addEventListener('click', (e) => {
                    e.stopPropagation();
                    CommentsModule.expand();
                });
            }

            const minBar = document.getElementById('comments-min-bar');
            if (minBar) {
                minBar.addEventListener('click', (e) => {
                    e.stopPropagation();
                    CommentsModule.expand();
                });
            }

            const form = document.getElementById('comments-form');
            const input = document.getElementById('comment-input');
            if (form && input) {
                form.addEventListener('submit', async (e) => {
                    e.preventDefault();
                    const text = input.value;
                    if (!text.trim()) return;
                    const ok = await CommentsModule.addComment(text);
                    if (ok) {
                        input.value = '';
                        input.focus();
                    }
                });

                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        form.requestSubmit();
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        CommentsModule.minimize();
                    }
                });
            }

            // Prevent clicks/scrolls inside comments UI from interacting with canvas or shield
            ['comments-panel', 'comments-minimized-dock'].forEach(elId => {
                const el = document.getElementById(elId);
                if (!el) return;
                ['pointerdown', 'mousedown', 'wheel'].forEach(evtName => {
                    el.addEventListener(evtName, (e) => e.stopPropagation());
                });
            });

            window.addEventListener('resize', updateDockPosition);

            syncAuthorInputFromUser();
            updateVisibilityState();
            CommentsModule.loadComments(getActiveBoardId());
        }
    };

    window.WhiteboardApp.comments = CommentsModule;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => CommentsModule.init());
    } else {
        CommentsModule.init();
    }
})(window);
