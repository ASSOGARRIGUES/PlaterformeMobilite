import { createTheme } from '@mantine/core'
import { BRAND_COLOR } from './brandColor'

/**
 * Couleur de l'application : barre du haut, boutons, liens, onglets, champs actifs.
 * Les composants Mantine la prennent par défaut : ne pas écrire de `color` sur un bouton ordinaire.
 * La teinte principale est l'indice 6, celui que Mantine utilise par défaut. Les autres sont ses nuances
 * claires (fonds) et foncées (survol), à revoir si la couleur change beaucoup.
 */
export const theme = createTheme({
  primaryColor: 'brand',
  colors: {
    brand: [
      '#e3fafc', '#c5f6fa', '#99e9f2', '#66d9e8', '#3bc9db', '#1098ad',
      BRAND_COLOR, '#0b7285', '#095c6b', '#074a57',
    ],
  },
})
