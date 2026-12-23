import { useCallback, useEffect, useState } from 'react'
import { useRepositories } from '../../data/context'

type Meetings = { urls: Record<string, string>; lastUrl: string | null }

/** Görüşme bağlantıları. Çevrimdışıyken veya demoda `urls` yoktur ve düğmeler gizlenir. */
export function useMeetings() {
  const { online } = useRepositories()
  const [meetings, setMeetings] = useState<Meetings>()

  const load = useCallback(() => online?.meetings().then(setMeetings, () => undefined), [online])
  useEffect(() => void load(), [load])

  async function setUrl(appointmentId: string, url: string | null) {
    await online!.setMeeting(appointmentId, url)
    await load()
  }
  return { urls: meetings?.urls, lastUrl: meetings?.lastUrl ?? null, setUrl }
}
