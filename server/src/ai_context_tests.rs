//! Tests of ai_context.rs: what the model gets to read.
use super::*;

/// Thu 24 Dec 2026, 21:00 UTC (23:00 in Jerusalem).
const NOW: i64 = 1_798_146_000_000;
const HOUR: i64 = 3_600_000;

fn store() -> Store {
    let s = Store::open(":memory:").unwrap();
    s.0.execute_batch(&format!("INSERT INTO rooms(id,name,pf,grp,unread,last_ts) VALUES('!judo','Judo Team','wa',1,2,{NOW}),('!anna','Anna','ig',0,0,{NOW}),('!off','Off','wa',0,0,{NOW});
        INSERT INTO rooms(id,name,pf,grp,hidden,last_ts) VALUES('!hid','Hid','wa',0,1,{NOW});
        INSERT INTO members(room,user,name) VALUES('!judo','@whatsapp_1:h','Dana'),('!judo','@whatsapp_2:h','Omer'),('!anna','@meta_3:h','Anna');")).unwrap();
    s
}
fn add(s: &Store, id: &str, room: &str, ago_h: i64, sender: &str, body: &str) {
    s.0.execute("INSERT INTO messages(id,room,ts,sender,me,body) VALUES(?1,?2,?3,?4,?5,?6)",
        rusqlite::params![id, room, NOW - ago_h * HOUR, sender, sender.is_empty(), body]).unwrap();
}
fn read(s: &Store, question: &str, focus: &[&str], days: u32, b: &Budget) -> Built {
    let focus: Vec<String> = focus.iter().map(|f| f.to_string()).collect();
    let skip = HashSet::from(["!off".to_string()]);
    let clock = s.owner_clock(Some("Asia/Jerusalem"), NOW).unwrap();
    build(s, &Want { question, focus: &focus, skip: &skip, since: since(days, NOW), clock }, b).unwrap()
}

#[test]
fn a_chat_reads_as_dated_lines_with_senders_and_replies() {
    let s = store();
    add(&s, "1", "!judo", 26, "@whatsapp_1:h", "who is coming\ntomorrow?");
    add(&s, "2", "!judo", 1, "", "me");
    add(&s, "3", "!judo", 0, "@whatsapp_4917:h", "me too");
    s.0.execute("UPDATE messages SET reply_to='1' WHERE id='2'", []).unwrap();
    s.0.execute("INSERT INTO chat_about(room,text,mine) VALUES('!judo','My judo team',1)", []).unwrap();
    let got = read(&s, "what happened in judo", &["!judo"], 30, &MEDIUM);
    assert!(got.text.contains("## Judo Team\nWhatsApp group, 2 people, 2 unread\nAbout (written by the owner): My judo team\n\
        -- Wed 23 Dec 2026 (yesterday) --\n21:00 Dana: who is coming tomorrow?\n\
        -- Thu 24 Dec 2026 (today) --\n22:00 Me (to Dana \"who is coming tomorrow?\"): me\n23:00 +4917: me too\n"), "{}", got.text);
    assert_eq!(got.read, "Read 3 messages in Judo Team, 23 Dec to 24 Dec");
}

#[test]
fn a_named_chat_is_not_crowded_out_and_has_no_gaps() {
    let s = store();
    for i in 0..400 { add(&s, &format!("a{i}"), "!anna", 0, "@meta_3:h", &format!("noise {i} {}", "x".repeat(80))) }
    for i in 0..60 { add(&s, &format!("j{i}"), "!judo", 60 - i, "@whatsapp_1:h", &format!("judo message {i}.")) }
    let got = read(&s, "what happened in the judo group recently", &["!judo"], 30, &SMALL).text;
    assert!((0..60).all(|i| got.contains(&format!("judo message {i}."))), "all of the chat in question");
    assert!(!got.contains("noise"), "no unrelated chat");
    let small = read(&s, "judo", &["!judo"], 30, &LOCAL).text;
    assert!(small.len() <= LOCAL.context && small.contains("judo message 59.") && small.contains("judo message 30."));
    let first = (0..60).find(|i| small.contains(&format!("judo message {i}."))).unwrap();
    assert!((first..60).all(|i| small.contains(&format!("judo message {i}."))), "the newest ones, no gaps");
    assert!(small.contains("there are older ones you were not given") || first == 0);
}

#[test]
fn other_chats_add_what_shares_the_words() {
    let s = store();
    add(&s, "1", "!judo", 5, "@whatsapp_1:h", "camp is on");
    add(&s, "2", "!anna", 4, "@meta_3:h", "are you going to the camp?");
    add(&s, "3", "!anna", 100, "@meta_3:h", "nice shoes");
    let got = read(&s, "what is new about the camp in judo", &["!judo"], 30, &MEDIUM).text;
    let (main, rest) = got.split_once("From other chats").unwrap();
    assert!(main.contains("camp is on") && rest.contains("## Anna\nInstagram, one-to-one chat\n") && rest.contains("going to the camp"));
}

#[test]
fn an_empty_chat_says_when_it_was_last_used() {
    let s = store();
    add(&s, "1", "!judo", 40 * 24, "@whatsapp_1:h", "old news");
    s.0.execute("UPDATE rooms SET last_ts=?1 WHERE id='!judo'", [NOW - 40 * DAY_MS]).unwrap();
    let got = read(&s, "judo", &["!judo"], 30, &MEDIUM);
    assert!(got.text.contains("No messages here in the time you can read. The last one was on Sat 14 Nov 2026, 23:00.") && !got.text.contains("old news"));
    assert_eq!(got.read, "Found no messages to read in Judo Team");
}

#[test]
fn reads_the_range_and_never_the_skipped_chats() {
    let s = store();
    add(&s, "1", "!anna", 40 * 24, "@meta_3:h", "old news");
    add(&s, "2", "!anna", 3 * 24, "@meta_3:h", "monday plan");
    add(&s, "3", "!judo", 24, "@whatsapp_1:h", "tuesday lunch");
    add(&s, "4", "!off", 24, "@z:h", "private thing");
    add(&s, "5", "!hid", 24, "@z:h", "hidden thing");
    let week = read(&s, "what happened this week", &[], 7, &MEDIUM).text;
    assert!(week.contains("monday plan") && week.contains("tuesday lunch"), "the fill reads the whole week:\n{week}");
    assert!(!week.contains("old news"), "older than the range");
    let all = read(&s, "private hidden", &["!off", "!hid"], 0, &MEDIUM).text;
    assert!(all.contains("old news") && !all.contains("private") && !all.contains("hidden"), "AI-off and hidden chats are never read, even when named");
    let tiny = Budget { context: all.find("Messages, by chat").unwrap() + 140, ..MEDIUM };
    assert!(read(&s, "news", &[], 0, &tiny).text.len() <= tiny.context, "stays within the budget");
}

#[test]
fn finds_words_in_any_case_and_what_a_named_person_said() {
    let s = store();
    add(&s, "1", "!judo", 200, "@whatsapp_2:h", "Поездка в субботу");
    add(&s, "2", "!judo", 199, "@whatsapp_1:h", "ok");
    let w = |question| hits(&s, &Want { question, focus: &[], skip: &HashSet::new(), since: 0, clock: s.owner_clock(None, NOW).unwrap() }, &MEDIUM).unwrap();
    assert!(w("когда поездка?").iter().any(|l| l.id == "1"));
    assert!(w("о поездке").iter().any(|l| l.id == "2"), "with the messages next to it");
    assert_eq!(w("what did omer say").first().map(|l| l.id.as_str()), Some("1"));
}

#[test]
fn media_says_what_it_is() {
    let c = |v: Value| said(Some(&v), v["body"].as_str().unwrap_or(""), &[], || Some("see you at six".into()));
    let url = "mxc://h/x";
    assert_eq!(c(serde_json::json!({ "msgtype": "m.image", "body": "IMG_1.jpg", "url": url })), "[photo]");
    assert_eq!(c(serde_json::json!({ "msgtype": "m.image", "body": "our mat", "filename": "IMG_1.jpg", "url": url })), "[photo] our mat");
    assert_eq!(c(serde_json::json!({ "msgtype": "m.file", "body": "plan.pdf", "url": url })), "[file] plan.pdf");
    assert_eq!(c(serde_json::json!({ "msgtype": "m.audio", "body": "", "url": url, "org.matrix.msc3245.voice": {} })), "[voice message] see you at six");
    let poll = crate::poll::START;
    assert_eq!(c(serde_json::json!({ "body": "Poll: When?", poll: { "question": { "org.matrix.msc1767.text": "When?" },
        "answers": [{ "id": "a", "org.matrix.msc1767.text": "Fri" }, { "id": "b", "org.matrix.msc1767.text": "Sat" }] } })), "[poll] When? Options: Fri / Sat (no votes)");
}

#[test]
fn size_and_range_set_what_is_read() {
    let conf = |provider: &str, size: &str| Conf { provider: provider.into(), url: String::new(), model: "m".into(), key: String::new(), days: 7, size: size.into() };
    assert_eq!(budget(&conf("groq", "small")).context, 40_000);
    assert_eq!(budget(&conf("groq", "medium")).context, 120_000);
    assert_eq!(budget(&conf("groq", "large")).context, 400_000);
    assert_eq!(budget(&conf("ollama", "large")).context, LOCAL.context, "Ollama stays small");
    assert_eq!(since(0, 10 * DAY_MS), 0, "everything");
    assert_eq!(since(7, 10 * DAY_MS), 3 * DAY_MS);
}

#[test]
fn the_clock_is_kept_for_when_no_app_is_asking() {
    let s = store();
    let at = |c: Clock| c.at(NOW).format("%H:%M").to_string();
    assert_eq!(at(s.owner_clock(Some("Asia/Jerusalem"), NOW).unwrap()), "23:00");
    assert_eq!(at(s.owner_clock(None, NOW).unwrap()), "23:00");
    assert_eq!(at(s.owner_clock(Some("Mars/Base"), NOW).unwrap()), "23:00");
}

#[test]
fn shows_reactions_votes_and_forwards() {
    let s = store();
    add(&s, "1", "!judo", 3, "@whatsapp_1:h", "camp on friday?");
    add(&s, "2", "!judo", 2, "@whatsapp_2:h", "\u{21b7} Forwarded\n\nthe hall is closed");
    let poll = serde_json::json!({ crate::poll::START: { "question": { "org.matrix.msc1767.text": "When?" },
        "answers": [{ "id": "a", "org.matrix.msc1767.text": "Fri" }, { "id": "b", "org.matrix.msc1767.text": "Sat" }] } });
    s.0.execute("INSERT INTO messages(id,room,ts,sender,me,body,content) VALUES('3','!judo',?1,'@whatsapp_1:h',0,'When?',?2)", rusqlite::params![NOW, poll.to_string()]).unwrap();
    s.0.execute_batch("INSERT INTO reactions(id,room,target,key,sender,me) VALUES('r1','!judo','1','👍','@whatsapp_2:h',0),('r2','!judo','1','❤️','@me:h',1);
        INSERT INTO votes(poll,sender,room,me,answers,ts) VALUES('3','@whatsapp_2:h','!judo',0,'[\"a\"]',1),('3','@me:h','!judo',1,'[\"a\"]',2);").unwrap();
    let got = read(&s, "judo", &["!judo"], 30, &MEDIUM).text;
    assert!(got.contains("Dana: camp on friday? [reactions: 👍 Omer, ❤️ Me]\n"), "{got}");
    assert!(got.contains("Omer: [forwarded] the hall is closed\n"), "{got}");
    assert!(got.contains("[poll] When? Options: Fri (2: Me, Omer) / Sat\n"), "{got}");
}

#[test]
fn people_and_chats_with_one_name_are_told_apart() {
    let s = store();
    s.0.execute_batch(&format!("INSERT INTO rooms(id,name,pf,grp,last_ts) VALUES('!anna2','Anna','wa',0,{NOW});
        INSERT INTO members(room,user,name) VALUES('!judo','@whatsapp_4915551234:h','Dana'),('!judo','@whatsapp_4915555678:h','Dana');")).unwrap();
    add(&s, "1", "!judo", 2, "@whatsapp_4915551234:h", "I am in");
    add(&s, "2", "!judo", 1, "@whatsapp_4915555678:h", "I am out");
    add(&s, "3", "!anna2", 1, "@whatsapp_9:h", "hi");
    let got = read(&s, "judo", &["!judo"], 30, &MEDIUM).text;
    assert!(got.contains("Dana (…1234): I am in") && got.contains("Dana (…5678): I am out"), "{got}");
    assert!(read(&s, "anna", &["!anna2"], 30, &MEDIUM).text.contains("## Anna (WhatsApp)\n"));
    let names = room_names(&s).unwrap();
    assert_eq!((names["!anna"].as_str(), names["!judo"].as_str()), ("Anna (Instagram)", "Judo Team"));
}

#[test]
fn talk_is_the_end_of_one_readable_chat() {
    let s = store();
    s.0.execute("UPDATE rooms SET ai_off=1 WHERE id='!off'", []).unwrap();
    for i in 0..5 { add(&s, &i.to_string(), "!anna", 5 - i, "@meta_3:h", &format!("m{i}")) }
    let clock = s.owner_clock(Some("Asia/Jerusalem"), NOW).unwrap();
    let t = talk(&s, "!anna", 2, NOW - HOUR * 2, clock, |l| if l.text == "m3" { "NEW " } else { "" }).unwrap().unwrap();
    assert!(t.text.starts_with("## Anna\nInstagram, one-to-one chat\n") && t.text.ends_with("20:00 Anna: m2\nNEW 21:00 Anna: m3\n"), "{}", t.text);
    assert!(talk(&s, "!off", 2, NOW, clock, |_| "").unwrap().is_none());
}
