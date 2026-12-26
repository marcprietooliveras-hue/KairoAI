// Deja la respuesta en la cuenta del usuario, con su propio permiso, para que
// la app la recoja aunque se haya cerrado a mitad.
export async function saveReply({ projectId, uid, token, chatId, req, result }) {
  const text = (value) => ({ stringValue: value });
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(uid)}?updateMask.fieldPaths=replies.${chatId}`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields: { replies: { mapValue: { fields: {
        [chatId]: { mapValue: { fields: { req: text(req), result: text(JSON.stringify(result)) } } },
      } } } } }),
      signal: AbortSignal.timeout(6000),
    },
  );
  if (!res.ok) throw new Error(`Firestore ${res.status}`);
}
