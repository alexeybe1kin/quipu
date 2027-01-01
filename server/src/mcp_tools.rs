//! The MCP tools: one row each. A row with a path is one owner API route (docs/server-api.md): arguments named in the
//! path go there, the rest into the query (GET) or the JSON body. A row without one is written out in mcp_read.rs.
//! Left out on purpose: API keys, AI and speech settings, linking accounts, device notifications and the per-chat
//! "AI off" switch. A tricked AI could use those to send chats elsewhere, or open what the owner closed to it.

use crate::mcp::Access;
use serde_json::{Map, Value, json};

/// What a tool does, so an AI app knows which ones to ask the owner about.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Read,
    /// Changes something in Quipu that can be changed back.
    Change,
    /// Reaches other people (counted against the per-minute limit).
    Send,
    /// Blocks or deletes.
    Remove,
}

#[derive(Clone, Copy)]
pub enum Ty { Text, Int, Flag, Texts, Ints, One(&'static [&'static str]) }

#[derive(Clone, Copy)]
pub struct Arg {
    pub name: &'static str,
    /// Its name in the API: "a.b" is a field of an object, "?a" goes into the query even with a body.
    pub key: &'static str,
    pub ty: Ty,
    pub must: bool,
    about: &'static str,
}

impl Arg {
    const fn opt(mut self) -> Self { self.must = false; self }
    const fn key(mut self, k: &'static str) -> Self { self.key = k; self }
}
const fn arg(name: &'static str, ty: Ty, about: &'static str) -> Arg { Arg { name, key: name, ty, must: true, about } }

pub struct Tool {
    pub name: &'static str,
    pub kind: Kind,
    /// Method and path, or "" for the ones in mcp_read.rs.
    pub route: (&'static str, &'static str),
    pub args: &'static [Arg],
    about: &'static str,
}

const fn tool(name: &'static str, kind: Kind, route: (&'static str, &'static str), args: &'static [Arg], about: &'static str) -> Tool {
    Tool { name, kind, route, args, about }
}

impl Tool {
    pub fn allowed(&self, a: Access) -> bool { a == Access::Full || self.kind == Kind::Read }

    pub fn describe(&self) -> Value {
        let mut props = Map::new();
        for a in self.args {
            let mut p = match a.ty {
                Ty::Text => json!({ "type": "string" }),
                Ty::Int => json!({ "type": "integer" }),
                Ty::Flag => json!({ "type": "boolean" }),
                Ty::Texts => json!({ "type": "array", "items": { "type": "string" } }),
                Ty::Ints => json!({ "type": "array", "items": { "type": "integer" } }),
                Ty::One(all) => json!({ "type": "string", "enum": all }),
            };
            p["description"] = json!(a.about);
            props.insert(a.name.into(), p);
        }
        let must: Vec<&str> = self.args.iter().filter(|a| a.must).map(|a| a.name).collect();
        let title = self.name.replace('_', " ");
        json!({ "name": self.name, "title": title, "description": self.about,
            "inputSchema": { "type": "object", "properties": props, "required": must, "additionalProperties": false },
            "annotations": { "title": title, "readOnlyHint": self.kind == Kind::Read,
                "destructiveHint": matches!(self.kind, Kind::Send | Kind::Remove), "openWorldHint": self.kind == Kind::Send } })
    }
}

use Kind::{Change, Read, Remove, Send};
use Ty::{Flag, Int, Ints, One, Text, Texts};

const OWN: (&str, &str) = ("", "");
const APPS: Ty = One(&["wa", "ig", "tg", "tt", "mx"]);
const CHAT: Arg = arg("chat", Text, "Chat id from list_chats or search_messages");
const CHATS: Arg = arg("chats", Texts, "Chat ids");
const MSG: Arg = arg("message", Text, "Message id");
const PERSON: Arg = arg("person", Text, "The person's id: `peer` of a one-to-one chat, or `fromId` of a group message");
const LIMIT: Arg = arg("limit", Int, "How many at most").opt();
const ID: Arg = arg("id", Int, "Its id from the list");
const TEXT: Arg = arg("text", Text, "The text");
const AFTER: Arg = arg("after", Text, "Only later than this: a date (2026-12-24), an RFC 3339 time, or a message id").opt();
const BEFORE: Arg = arg("before", Text, "Only earlier than this: a date, an RFC 3339 time, or a message id (use `earlier` from the last answer to page back)").opt();

pub const TOOLS: &[Tool] = &[
    // Reading
    tool("list_chats", Read, OWN, &[arg("name", Text, "Only chats whose name or tag contains this").opt(), arg("app", APPS, "Only this app: wa WhatsApp, ig Instagram, tg Telegram, tt TikTok, mx Matrix").opt(),
        arg("show", One(&["all", "unread", "unanswered", "groups", "people", "archived"]), "Which chats; unanswered: one-to-one chats where the other person wrote last").opt(), LIMIT, arg("offset", Int, "Skip this many").opt()],
        "Every chat, newest first, with its app, unread count, settings and last message. Also gives the current time and the owner's timezone."),
    tool("read_chat", Read, OWN, &[CHAT, BEFORE, AFTER, LIMIT], "Messages of one chat, oldest first: the newest ones, or a stretch before or after a time or message. Does not mark it read."),
    tool("search_messages", Read, OWN, &[arg("query", Text, "Words that must all be in the message, in any language and case; also finds file names, polls and voice messages already turned into text").opt(),
        Arg { must: false, ..CHAT }, arg("app", APPS, "Only this app").opt(), arg("from", Text, "\"me\", or part of the sender's name").opt(),
        arg("kind", One(&["image", "video", "gif", "voice", "audio", "file", "sticker", "link", "poll"]), "Only messages of this kind").opt(), AFTER, BEFORE, LIMIT],
        "Searches all chats, newest first. Give a query, or only filters."),
    tool("get_message", Read, OWN, &[CHAT, MSG], "One message in full, with its earlier versions when it was edited."),
    tool("view_media", Read, OWN, &[CHAT, MSG], "The photo, sticker, video still or file (up to 5 MB) of a message."),
    tool("load_older_messages", Read, OWN, &[CHAT], "Fetches up to 500 older events of a chat into Quipu, so read_chat and search_messages find them. Call again until `start` is true."),
    tool("list_blocked_chats", Read, OWN, &[], "Chats that are hidden or blocked, for unblock_chat."),
    tool("message_info", Read, ("GET", "/v1/chats/{chat}/messages/{message}/info"), &[CHAT, MSG], "When a message was sent, delivered and read, and by whom (times in ms)."),
    tool("transcribe_voice", Read, ("POST", "/v1/chats/{chat}/messages/{message}/transcript"), &[CHAT, MSG, arg("lang", Text, "Language code, when known").key("?lang").opt()], "The words of a voice message."),
    tool("translate", Read, ("POST", "/v1/translate"), &[TEXT, arg("to", Text, "Language code, for example en, ru, he")], "Translates text with the owner's AI model."),
    tool("open_video_link", Read, ("POST", "/v1/clips"), &[arg("url", Text, "The `clip` link of a message")], "A TikTok or Instagram video link: its text, author, counts and top comments. Can take a few minutes."),
    tool("get_recap", Read, ("GET", "/v1/recap"), &[], "Home's recap of the last 24 hours."),
    tool("list_emergencies", Read, ("GET", "/v1/emergencies"), &[], "Messages that looked like an emergency."),
    tool("list_dates", Read, ("GET", "/v1/dates"), &[], "Birthdays, exams, trips and other dates people mentioned, for the next 30 days."),
    tool("get_chat_description", Read, ("GET", "/v1/chats/{chat}/about"), &[CHAT], "The short text on what a chat is about."),
    tool("get_person", Read, ("GET", "/v1/people/{person}"), &[PERSON], "A contact card: name and linked accounts on every app."),
    tool("find_person", Read, ("POST", "/v1/people/find"), &[arg("query", Text, "A phone number with country code, a profile link or an @user name").key("q")], "Finds someone on WhatsApp, Instagram or TikTok by number, link or user name."),
    tool("chat_with_person", Read, ("GET", "/v1/people/{person}/dm"), &[PERSON], "The id of the owner's one-to-one chat with someone."),
    tool("list_link_candidates", Read, ("GET", "/v1/people/{person}/candidates"), &[PERSON], "Contacts on all apps that could be linked to this person's card."),
    tool("list_same_person_questions", Read, ("GET", "/v1/matches"), &[], "Pairs of accounts Quipu thinks are one person."),
    tool("get_lookup", Read, ("GET", "/v1/chats/{chat}/lookup"), &[CHAT], "Public accounts found under a contact's user name."),
    tool("get_scam_check", Read, ("GET", "/v1/chats/{chat}/check"), &[CHAT], "The scam check of a new contact: risk score and signs."),
    tool("list_new_people", Read, ("GET", "/v1/checks/new"), &[], "New people who wrote, with their scam checks."),
    tool("check_draft", Read, ("POST", "/v1/chats/{chat}/guard"), &[CHAT, TEXT], "Asks the send guard whether a draft should be held back, and why."),
    tool("list_lists", Read, ("GET", "/v1/lists"), &[], "The owner's chat lists (Family, Judo...)."),
    tool("list_tags", Read, ("GET", "/v1/chat-tags"), &[], "The owner's tags on chats."),
    tool("get_modes", Read, ("GET", "/v1/modes"), &[], "Who can reach the owner now, and whether they appear offline."),
    tool("get_app_status", Read, ("GET", "/v1/bridges"), &[], "Which messengers are linked and working."),
    tool("get_my_profile", Read, ("GET", "/v1/me"), &[], "The owner's Quipu name and About."),
    tool("get_my_app_profiles", Read, ("GET", "/v1/me/apps"), &[], "How the owner appears on each linked app."),
    tool("get_streaks", Read, ("GET", "/v1/streak"), &[], "TikTok streak settings and chats."),
    tool("list_saved_videos", Read, ("GET", "/v1/saved"), &[], "Videos put aside for someone."),
    tool("search_gifs", Read, ("GET", "/v1/gifs"), &[arg("query", Text, "What to look for; empty: trending").key("q"), arg("stickers", Flag, "Stickers instead of GIFs").opt()], "Searches GIPHY."),
    tool("list_stickers", Read, ("GET", "/v1/stickers"), &[], "The owner's saved stickers."),
    // Reaching people
    tool("send_message", Send, ("POST", "/v1/chats/{chat}/messages"), &[CHAT, TEXT, arg("reply_to", Text, "Id of the message in this chat it answers").key("replyTo").opt()], "Sends a text to a chat, now."),
    tool("send_file", Send, OWN, &[CHAT, arg("data", Text, "The file as base64, up to 10 MB"), arg("name", Text, "File name"), arg("mime", Text, "Type, for example image/jpeg"), arg("caption", Text, "Text under it").opt()], "Sends a photo, video, sound or document."),
    tool("schedule_message", Send, ("POST", "/v1/chats/{chat}/scheduled"), &[CHAT, TEXT, arg("at", Text, "RFC 3339 time with offset (2026-12-24T18:00:00+02:00), or when:reply, when:read, when:typing to wait for the other person"),
        arg("delay", Ints, "[min, max] seconds to wait after a when: happens, up to 3600").opt(), arg("typing_seconds", Int, "Show \"typing…\" this long first, 1 to 900").key("typing.secs").opt()], "Sends a text later. It then goes out without another question; cancel_scheduled stops it."),
    tool("forward_message", Send, ("POST", "/v1/chats/{chat}/forward"), &[arg("chat", Text, "Chat to send the copy to"), arg("message", Text, "Id of the message to copy, from any chat").key("msg")], "Forwards a message to another chat."),
    tool("react", Send, ("POST", "/v1/chats/{chat}/messages/{message}/react"), &[CHAT, MSG, arg("emoji", Text, "One emoji").key("key")], "Adds an emoji to a message, or takes it back when it is already there."),
    tool("send_poll", Send, ("POST", "/v1/chats/{chat}/poll"), &[CHAT, arg("question", Text, "The question").key("q"), arg("options", Texts, "2 to 12 answers").key("opts"), arg("multiple", Flag, "Several answers allowed").key("multi").opt()], "Sends a poll."),
    tool("vote", Send, ("POST", "/v1/chats/{chat}/messages/{message}/vote"), &[CHAT, MSG, arg("answers", Texts, "Option ids from the poll; empty takes the vote back")], "Votes on a poll."),
    tool("send_gif", Send, ("POST", "/v1/chats/{chat}/gif"), &[CHAT, arg("gif", Text, "Id from search_gifs").key("id"), arg("title", Text, "Its title").opt()], "Sends a GIF."),
    tool("send_sticker", Send, ("POST", "/v1/chats/{chat}/sticker"), &[CHAT, arg("sticker", Text, "Id from list_stickers").key("id")], "Sends a saved sticker."),
    tool("show_typing", Send, ("POST", "/v1/chats/{chat}/typing/show"), &[CHAT, arg("seconds", Int, "How long").key("secs")], "Shows \"typing…\" in a chat with no message."),
    tool("create_group", Send, ("POST", "/v1/groups"), &[arg("app", One(&["wa", "ig"]), "Where").key("pf"), arg("name", Text, "Group name"), CHATS], "Makes a group on WhatsApp or Instagram with the people of these one-to-one chats."),
    tool("set_streaks", Send, ("PUT", "/v1/streak"), &[arg("on", Flag, "Keep streaks by itself").opt(), arg("at", Text, "HH:MM").opt(), arg("texts", Texts, "Texts to pick from").opt(), arg("both", Flag, "Only when they wrote too").opt()], "Settings of the daily automatic TikTok streak message."),
    tool("set_chat_streak", Send, ("PUT", "/v1/streak/chats/{chat}"), &[CHAT, arg("mode", One(&["auto", "on", "off"]), "auto follows the main setting"), arg("text", Text, "Own text").opt(), arg("at", Text, "Own time, HH:MM").opt()], "The daily streak message of one TikTok chat."),
    // Changing things in Quipu
    tool("cancel_scheduled", Change, ("DELETE", "/v1/chats/{chat}/scheduled/{message}"), &[CHAT, MSG], "Cancels a message that is waiting to be sent (`scheduled` in read_chat)."),
    tool("mark_read", Change, ("POST", "/v1/chats/{chat}/read"), &[CHAT, arg("tell_them", Flag, "true sends the read receipt, so they see it; false marks it read only in Quipu").key("receipt")], "Marks a chat as read."),
    tool("update_chat", Change, ("PATCH", "/v1/chats/{chat}"), &[CHAT, arg("muted", Flag, "No notifications").opt(), arg("archived", Flag, "Out of the inbox").opt(), arg("priority", Int, "0 to 5").key("prio").opt(),
        arg("passes_dnd", Flag, "Gets through Do not disturb").key("dndPass").opt(), arg("no_receipts", Flag, "Never send read receipts").key("noReceipts").opt(), arg("trust", One(&["none", "trusted", "careful"]), "How far the owner trusts them").opt(),
        arg("scam_check_hidden", Flag, "Hide its scam check on Home").key("scamHidden").opt()], "Changes a chat's settings."),
    tool("set_chat_tags", Change, ("PUT", "/v1/chat-tags/{chat}"), &[CHAT, arg("tags", Texts, "All its tags; replaces the old ones")], "Sets a chat's tags."),
    tool("set_chat_description", Change, ("PUT", "/v1/chats/{chat}/about"), &[CHAT, arg("text", Text, "Up to 1,000 letters; empty lets Quipu's AI write it")], "Writes a chat's description."),
    tool("create_list", Change, ("POST", "/v1/lists"), &[arg("name", Text, "Its name"), Arg { must: false, ..CHATS }], "Makes a chat list."),
    tool("update_list", Change, ("PATCH", "/v1/lists/{id}"), &[ID, arg("name", Text, "New name").opt(), arg("chats", Texts, "All its chats; replaces the old set").opt()], "Renames a list or changes its chats."),
    tool("refresh_recap", Change, ("POST", "/v1/recap"), &[], "Has Quipu's AI write the recap again."),
    tool("mark_emergency_handled", Change, ("POST", "/v1/chats/{chat}/handled"), &[CHAT], "Clears a chat's emergency flag."),
    tool("run_scam_check", Change, ("POST", "/v1/chats/{chat}/check"), &[CHAT], "Checks a contact again; searches the web for their profile photo."),
    tool("run_lookup", Change, ("POST", "/v1/chats/{chat}/lookup"), &[CHAT, arg("handle", Text, "User name to look for").opt()], "Looks for public accounts under a contact's user name. Takes about a minute."),
    tool("link_lookup", Change, ("POST", "/v1/chats/{chat}/lookup/links"), &[CHAT, arg("url", Text, "Url of a hit")], "Links a found account to the contact."),
    tool("unlink_lookup", Change, ("DELETE", "/v1/chats/{chat}/lookup/links"), &[CHAT, arg("url", Text, "Url of a linked account")], "Unlinks a found account."),
    tool("update_person", Change, ("PATCH", "/v1/people/{person}"), &[PERSON, arg("name", Text, "New name").opt(), arg("muted", Flag, "Mute them on every app").opt()], "Renames or mutes a person."),
    tool("link_people", Change, ("POST", "/v1/people/{person}/link"), &[PERSON, arg("other", Text, "Id of their other account")], "Puts two accounts on one contact card."),
    tool("unlink_person", Change, ("POST", "/v1/people/{person}/unlink"), &[PERSON], "Takes an account off its contact card."),
    tool("answer_same_person", Change, ("POST", "/v1/matches/{id}"), &[ID, arg("same", Flag, "Whether they are one person")], "Answers a same-person question."),
    tool("set_modes", Change, ("PATCH", "/v1/modes"), &[arg("reach", One(&["all", "dnd", "never"]), "Who can reach the owner").opt(), arg("until", Text, "Until when, in words").opt(), arg("offline", Flag, "Appear offline").opt(), arg("soft_landing", Flag, "Soft landing").key("softLanding").opt()], "Changes Do not disturb and presence."),
    tool("save_video", Change, ("POST", "/v1/saved"), &[CHAT, arg("url", Text, "TikTok or Instagram link")], "Puts a video aside for a chat."),
    tool("save_sticker", Change, ("POST", "/v1/stickers"), &[arg("message", Text, "Message with the sticker").key("msg")], "Keeps a sticker someone sent."),
    tool("update_my_profile", Change, ("PATCH", "/v1/me"), &[arg("name", Text, "1 to 25 characters").opt(), arg("about", Text, "Up to 139 characters").opt()], "Changes the owner's Quipu name or About."),
    tool("unblock_chat", Change, ("POST", "/v1/chats/{chat}/unblock"), &[CHAT, arg("app", APPS, "Only on this app").key("pf").opt()], "Takes a block back."),
    // Removing
    tool("block_chat", Remove, ("POST", "/v1/chats/{chat}/block"), &[CHAT, arg("how", One(&["hide", "platform", "everywhere"]), "hide: only in Quipu, they are not told; platform: a real block on `app`; everywhere: a real block on every app").key("kind"), arg("app", APPS, "With platform").key("pf").opt()], "Hides or blocks a person. Ask the owner first."),
    tool("delete_list", Remove, ("DELETE", "/v1/lists/{id}"), &[ID], "Deletes a chat list (not its chats)."),
    tool("forget_date", Remove, ("DELETE", "/v1/dates/{id}"), &[ID], "Forgets a remembered date."),
    tool("remove_saved_video", Remove, ("DELETE", "/v1/saved/{id}"), &[ID], "Drops a saved video."),
];
