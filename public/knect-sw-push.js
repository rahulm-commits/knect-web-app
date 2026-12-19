/* Shared Knect background push & notification action handler */

function sanitizePushPreviewText(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '';
  return text
    .replace(/https?:\/\/[^\s]+/gi, (match) => {
      try {
        const parsed = new URL(match);
        if (parsed.searchParams.has('live')) return 'Live room invite';
        if (parsed.searchParams.has('game')) return 'Game invite';
        if (parsed.searchParams.has('call')) return 'Call invite';
        if (parsed.searchParams.has('chat')) return 'Chat link';
        const host = parsed.hostname.replace(/^www\./i, '');
        return host ? 'Link (' + host + ')' : 'Shared link';
      } catch {
        return 'Shared link';
      }
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      try {
        data = { body: event.data.text() };
      } catch {
        data = {};
      }
    }
  }

  const kind = data.kind === 'call' ? 'call' : 'message';
  const title = typeof data.title === 'string' && data.title ? data.title : 'Knect';
  const rawBody =
    typeof data.body === 'string' && data.body
      ? data.body
      : kind === 'call'
        ? 'Incoming call · Tap to answer'
        : 'New message';
  const body = sanitizePushPreviewText(rawBody) || (kind === 'call' ? 'Incoming call · Tap to answer' : 'New message');
  const icon = typeof data.icon === 'string' && data.icon ? data.icon : '/pwa-192x192.png';
  const tag =
    typeof data.tag === 'string' && data.tag
      ? data.tag
      : kind === 'call' && data.callId
        ? 'knect-call-' + data.callId
        : data.conversationId
          ? 'knect-chat-' + data.conversationId
          : 'knect-alert';

  const options = {
    body,
    icon,
    badge: '/pwa-192x192.png',
    tag,
    renotify: true,
    requireInteraction: kind === 'call' ? true : Boolean(data.requireInteraction),
    vibrate: kind === 'call' ? [450, 180, 450, 180, 450] : [200, 90, 200],
    silent: false,
    data: {
      kind,
      url:
        typeof data.url === 'string' && data.url
          ? data.url
          : kind === 'call' && data.callId
            ? '/?call=' + encodeURIComponent(data.callId) + '&callAction=open'
            : data.conversationId
              ? '/?chat=' + encodeURIComponent(data.conversationId)
              : '/',
      callId: data.callId || '',
      calleeUid: data.calleeUid || '',
      callerUid: data.callerUid || '',
      mode: data.mode || 'video',
      conversationId: data.conversationId || '',
      toUid: data.toUid || '',
      deliveryToken: data.deliveryToken || '',
    },
    actions: Array.isArray(data.actions)
      ? data.actions
      : kind === 'call'
        ? [
            { action: 'answer', title: 'Answer' },
            { action: 'decline', title: 'Decline' },
          ]
        : [],
  };

  const tasks = [self.registration.showNotification(title, options)];

  if (kind === 'message' && data.deliveryToken && data.conversationId) {
    tasks.push(
      fetch('/api/notify/message-delivered', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toUid: data.toUid || '',
          conversationId: data.conversationId,
          deliveryToken: data.deliveryToken,
        }),
      }).catch(() => {})
    );
  }

  tasks.push(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientsList) => {
        for (const client of clientsList) {
          try {
            client.postMessage({
              type: 'knect:push-received',
              kind,
              callId: data.callId || '',
              conversationId: data.conversationId || '',
            });
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {})
  );

  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const data = (notification && notification.data) || {};
  const action = event.action || '';

  if (data.kind === 'call' && action === 'decline' && data.callId) {
    notification.close();
    event.waitUntil(
      (async () => {
        try {
          await fetch('/api/calls/' + encodeURIComponent(data.callId) + '/decline', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              callId: data.callId,
              calleeUid: data.calleeUid || '',
            }),
          });
        } catch {
          // ignore network errors
        }
        const clientsList = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clientsList) {
          client.postMessage({
            type: 'knect:notif-action',
            kind: 'call',
            callId: data.callId,
            action: 'decline',
          });
        }
      })()
    );
    return;
  }

  if (data.kind === 'call' && (action === 'mute' || action === 'unmute' || action === 'end')) {
    if (action === 'end') {
      notification.close();
    }
    event.waitUntil(
      (async () => {
        const clientsList = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clientsList) {
          client.postMessage({
            type: 'knect:notif-action',
            kind: 'call',
            callId: data.callId || '',
            action,
          });
        }
      })()
    );
    return;
  }

  notification.close();

  let targetUrl = typeof data.url === 'string' && data.url ? data.url : '/';
  if (data.kind === 'call' && data.callId) {
    targetUrl =
      '/?call=' +
      encodeURIComponent(data.callId) +
      '&callAction=' +
      encodeURIComponent(action === 'answer' ? 'answer' : 'open');
  } else if (data.kind === 'message' && data.conversationId) {
    targetUrl = '/?chat=' + encodeURIComponent(data.conversationId);
  }

  event.waitUntil(
    (async () => {
      const clientsList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      let targetClient = null;
      for (const client of clientsList) {
        if ('focus' in client) {
          if (client.visibilityState === 'visible') {
            targetClient = client;
            break;
          }
          if (!targetClient) targetClient = client;
        }
      }

      if (targetClient) {
        let focused = false;
        try {
          const res = await targetClient.focus();
          focused = Boolean(res || targetClient);
        } catch {
          focused = false;
        }
        if (focused) {
          targetClient.postMessage({
            type: 'knect:notif-action',
            kind: data.kind || 'message',
            callId: data.callId || '',
            conversationId: data.conversationId || '',
            action: action === 'return' ? 'open' : action || 'open',
          });
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
