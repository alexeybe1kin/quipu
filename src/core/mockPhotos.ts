/* Mock photos: the ones the owner adds to a person, one of them the main picture. Kept in memory like the rest of
   the sample data; a change reaches the app as a "chat" event, as from the server. */
import type { Backend } from "./backend";
import type { Chat, Contact, ContactPhoto } from "./types";

type PhotoCalls = Pick<Backend, "addPersonPhoto" | "setMainPhoto" | "removePersonPhoto">;
interface Sample { contact: (user: string) => Promise<Contact>; chats: () => Chat[]; show: (chatId: string, photo?: string) => void }

export function mockPhotos({ contact, chats, show }: Sample) {
  const kept: Record<string, ContactPhoto[]> = {}; // by account
  let seq = 0;

  const withPhotos = (c: Contact): Contact => {
    const photos = c.accounts.flatMap(a => kept[a.user] ?? []), main = photos.find(p => p.main);
    return { ...c, ...(main ? { photo: main.photo, photoFull: main.photoFull } : {}), photos: structuredClone(photos) };
  };
  const save = async (user: string, photos: ContactPhoto[]): Promise<Contact> => {
    kept[user] = photos;
    const c = withPhotos(await contact(user)), chat = chats().find(x => !x.group && x.peer === user);
    if (chat) show(chat.id, c.photo);
    return c;
  };
  const calls: PhotoCalls = {
    addPersonPhoto: async (user, photo) => {
      const had = kept[user] ?? [], url = URL.createObjectURL(photo);
      return save(user, [...had, { id: ++seq, photo: url, photoFull: url, main: !had.length }]);
    },
    setMainPhoto: async (user, id) => save(user, (kept[user] ?? []).map(p => ({ ...p, main: p.id === id }))),
    removePersonPhoto: async (user, id) => save(user, (kept[user] ?? []).filter(p => p.id !== id)),
  };
  return { withPhotos, calls };
}
