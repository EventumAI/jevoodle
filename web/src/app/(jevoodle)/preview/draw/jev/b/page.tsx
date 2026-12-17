import { Explainer } from '@/components/jevoodle/explainer/Explainer'
import { explainerMetadata } from '@/components/jevoodle/explainer/metadata'
export const metadata = explainerMetadata('b')
export default function Page() {
  return <Explainer option="b" />
}
