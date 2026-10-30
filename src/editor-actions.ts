export const editorActions = [
  { id: 'title', label: 'Titolo', search: 'title titolo' },
  { id: 'subtitle', label: 'Sottotitolo', search: 'subtitle sottotitolo' },
  { id: 'image', label: 'Immagine', search: 'image immagine png importa' },
  { id: 'capture', label: 'Cattura schermata', search: 'image immagine screenshot capture cattura' },
  { id: 'video', label: 'Video', search: 'video mp4 importa' },
  { id: 'record', label: 'Registra video', search: 'video recording registra' },
  { id: 'table', label: 'Tabella', search: 'table tabella' },
  { id: 'command', label: 'Comando', search: 'command comando' },
  { id: 'warning', label: 'Avviso', search: 'warning avviso' },
  { id: 'choice', label: 'Scelta', search: 'choice scelta' },
  { id: 'expected', label: 'Risultato atteso', search: 'expected result risultato atteso' },
  { id: 'error', label: 'Percorso di errore', search: 'error path percorso errore' },
  { id: 'link', label: 'Link', search: 'link collegamento' },
] as const;
export type EditorAction = typeof editorActions[number]['id'];
export function matchingActions(query: string) {
  return editorActions.filter(action => action.search.includes(query.trim().toLowerCase()));
}
