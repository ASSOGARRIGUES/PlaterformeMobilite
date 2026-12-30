import Compressor from 'compressorjs'

/**
 * Photo ramenée à 1600 px de large, JPEG qualité 0,7 : quelques centaines de Ko au lieu de plusieurs Mo. Utilisée par le
 * contrôle technique, les dégâts et les opérations ; une photo gardée sur le téléphone (story 6.1) y prend moins de place.
 */
export function compressPhoto(file: File): Promise<File> {
  return new Promise((resolve, reject) => {
    new Compressor(file, { maxWidth: 1600, quality: 0.7, mimeType: 'image/jpeg', success: (result) => resolve(result as File), error: reject })
  })
}

/** Photo compressée ; si la compression échoue (format inconnu du navigateur), le fichier d'origine. */
export const compressedOrOriginal = (file: File) => compressPhoto(file).catch(() => file)
