/** Même règle que l'application mobile : 1 600 px au plus grand côté, JPEG qualité 70. */
const MAX_SIDE = 1600;
const QUALITY = 0.7;

/**
 * Photo allégée avant l'envoi. Un PDF n'est pas touché ; une image illisible par le navigateur, ou déjà plus légère, part telle quelle
 * (l'API contrôle de toute façon le format et la taille).
 */
export async function lighten(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' }); // photo de téléphone prise de côté
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.fillStyle = '#fff'; // un PNG transparent deviendrait noir
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob || (blob.size >= file.size && scale === 1)) return file;
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

/** Formulaire avec fichiers : les photos y sont allégées, le reste est inchangé. */
export async function lightenForm(form: FormData): Promise<FormData> {
  const light = new FormData();
  for (const [key, value] of form.entries()) light.append(key, value instanceof File ? await lighten(value) : value);
  return light;
}
