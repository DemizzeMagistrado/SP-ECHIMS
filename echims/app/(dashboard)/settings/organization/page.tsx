import { redirect } from 'next/navigation'

// The Organization tab was removed (it only repeated the workplace shown in Profile).
export default function OrganizationSettingsRoute() {
  redirect('/settings')
}
