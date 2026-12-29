import { Chat } from '@/components/chat/chat';
export const dynamic = 'force-dynamic'; // each visit may need its own cookie
export default function Page() {
  return <Chat />;
}
