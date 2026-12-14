// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

vi.mock('@refinedev/react-router-v6', () => ({ NavigateToResource: () => <p>accueil</p> }))
import { RedirectAfterLogin } from '../components/RedirectAfterLogin'
import { loginPath } from '../providers/auth-provider'

afterEach(cleanup)
const Page = () => {
  const { pathname, search } = useLocation()
  return <p>{pathname + search}</p>
}
const open = (url: string) => render(
  <MemoryRouter initialEntries={[url]}>
    <Routes><Route path="/login" element={<RedirectAfterLogin />} /><Route path="*" element={<Page />} /></Routes>
  </MemoryRouter>,
)

describe('RedirectAfterLogin', () => {
  it('ouvre la page demandée avant la connexion', () => {
    open(`/login?to=${encodeURIComponent('/vehicle/4?action=2')}`)
    expect(screen.getByText('/vehicle/4?action=2')).toBeTruthy()
  })
  it.each(['/login', '/login?to=https://exemple.fr', '/login?to=//exemple.fr', '/login?to=/%5Cexemple.fr', '/login?to=/%09/exemple.fr'])("sinon l'accueil (%s)", (url) => {
    open(url)
    expect(screen.getByText('accueil')).toBeTruthy()
  })
})

describe('loginPath', () => {
  it.each([
    ['/vehicle/4', '?action=2', '/login?to=%2Fvehicle%2F4%3Faction%3D2'],
    ['/login', '?to=%2Fvehicle%2F4', '/login?to=%2Fvehicle%2F4'],
    ['/', '', '/login'],
  ])('%s%s → %s', (pathname, search, expected) => {
    expect(loginPath({ pathname, search } as Location)).toBe(expected)
  })
})
