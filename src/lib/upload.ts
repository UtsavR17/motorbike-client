// Checks an uploaded document (supplier and reservation applications). Pure and without zod, so a
// form can run the same check in the browser before the server does.

type Kind = 'pdf' | 'jpg' | 'png';

const KINDS: Record<Kind, { mime: string; extensions: string[]; magic: number[] }> = {
  pdf: { mime: 'application/pdf', extensions: ['pdf'], magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  jpg: { mime: 'image/jpeg', extensions: ['jpg', 'jpeg'], magic: [0xff, 0xd8, 0xff] },
  png: { mime: 'image/png', extensions: ['png'], magic: [0x89, 0x50, 0x4e, 0x47] },
};

export interface DocumentInfo {
  name: string;
  size: number;
  type: string;
}

export interface UploadRules {
  kinds: Kind[];
  maxMb: number;
  missingMessage: string;
  typeMessage: string;
}

export type DocumentCheck = { ok: true; extension: Kind; contentType: string } | { ok: false; message: string };

/**
 * Size, extension, MIME type and content (magic bytes) must all agree on one of the allowed
 * kinds. `head` is the first bytes of the file (8 are enough).
 */
export function checkUpload(file: DocumentInfo | null, head: Uint8Array, rules: UploadRules): DocumentCheck {
  if (!file || !file.name) return { ok: false, message: rules.missingMessage };
  if (file.size <= 0) return { ok: false, message: 'The file is empty. Please choose another file' };
  if (file.size > rules.maxMb * 1024 * 1024) {
    return { ok: false, message: `The file must be ${rules.maxMb} MB or smaller` };
  }
  const extension = (file.name.split('.').pop() ?? '').toLowerCase();
  const kind = rules.kinds.find((k) => KINDS[k].magic.every((b, i) => head[i] === b));
  if (!kind || !KINDS[kind].extensions.includes(extension) || file.type.toLowerCase() !== KINDS[kind].mime) {
    return { ok: false, message: rules.typeMessage };
  }
  return { ok: true, extension: kind, contentType: KINDS[kind].mime };
}
