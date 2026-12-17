import { Explainer } from '@/components/jevoodle/explainer/Explainer'
import { explainerMetadata } from '@/components/jevoodle/explainer/metadata'
export const metadata = explainerMetadata('c')
export default function Page() {
  return <Explainer option="c" />
}
