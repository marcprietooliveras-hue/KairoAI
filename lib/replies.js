// Guarda en la cuenta del usuario, con su propio permiso, lo que prepara el
// servidor. Así la app lo recoge aunque se haya cerrado a mitad.
const text = (value) => ({ stringValue: value });

async function patch({ projectId, uid, token }, path, fields) {
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(uid)}${path}`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!res.ok) throw new Error(`Firestore ${res.status}`);
}

export const saveReply = (account, chatId, req, result) =>
  patch(account, `?updateMask.fieldPaths=replies.${chatId}`, { replies: { mapValue: { fields: {
    [chatId]: { mapValue: { fields: { req: text(req), result: text(JSON.stringify(result)) } } },
  } } } });

export const saveImage = (account, id, { mime, data }) =>
  patch(account, `/images/${id}`, { mime: text(mime), data: text(data) });
