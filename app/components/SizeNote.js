/* ملحوظة المقاسات: كلمة "ملحوظة" بارزة + النص (بتشتغل في السيرفر والكلاينت) */
import { splitNote } from '../lib/text';

export default function SizeNote({ note, label, className = '' }) {
  const text = splitNote(note);
  if (!text) return null;
  return (
    <p className={'size-note ' + className}>
      <b className="size-note-label">{label}</b>
      <span>{text}</span>
    </p>
  );
}
