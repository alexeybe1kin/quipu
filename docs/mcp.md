# Quipu for AI apps (MCP)

social-core has a [Model Context Protocol](https://modelcontextprotocol.io) server at `/mcp`. An AI app connected to it
can read and search every chat, send, react, schedule, and change what you can change in Quipu.

## Connect Claude Code

1. Make a token: `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`
2. On the server, put it in `.env` as `QUIPU_MCP_TOKENS=<token>` (or `QUIPU_MCP_READ_TOKENS=` for an AI that may only
   read) and restart social-core. Give each AI app its own token, separated by commas. Removing one revokes it.
3. On a computer in your tailnet:

```bash
claude mcp add --transport http --scope user quipu https://<server>.<tailnet>.ts.net/mcp --header "Authorization: Bearer <token>"
```

`/mcp` in Claude Code then shows quipu as connected. Any other app that speaks MCP over HTTP and can send a header works
the same way.

The server is reachable only inside your tailnet, so apps that connect from the internet (claude.ai, the Claude phone
app, cloud sessions) cannot use it. Do not open it with `tailscale funnel`: a single token would then be all that stands
between the internet and every chat.

## What it can do

- **Read** (34): `list_chats`, `read_chat`, `search_messages`, `get_message`, `view_media`, `load_older_messages`, `list_blocked_chats`, `message_info`, `transcribe_voice`, `translate`, `open_video_link`, `get_recap`, `list_emergencies`, `list_dates`, `get_chat_description`, `get_person`, `find_person`, `chat_with_person`, `list_link_candidates`, `list_same_person_questions`, `get_lookup`, `get_scam_check`, `list_new_people`, `check_draft`, `list_lists`, `list_tags`, `get_modes`, `get_app_status`, `get_my_profile`, `get_my_app_profiles`, `get_streaks`, `list_saved_videos`, `search_gifs`, `list_stickers`
- **Reach people** (13): `send_message`, `send_file`, `schedule_message`, `forward_message`, `react`, `send_poll`, `vote`, `send_gif`, `send_sticker`, `show_typing`, `create_group`, `set_streaks`, `set_chat_streak`
- **Change Quipu** (22): `cancel_scheduled`, `mark_read`, `update_chat`, `set_chat_tags`, `set_chat_description`, `create_list`, `update_list`, `refresh_recap`, `mark_emergency_handled`, `run_scam_check`, `run_lookup`, `link_lookup`, `unlink_lookup`, `update_person`, `link_people`, `unlink_person`, `answer_same_person`, `set_modes`, `save_video`, `save_sticker`, `update_my_profile`, `unblock_chat`
- **Block and delete** (4): `block_chat`, `delete_list`, `forget_date`, `remove_saved_video`

The server keeps the messages it has seen, and at least the last 120 events of each chat. `load_older_messages` fetches
what the bridge brought in before that. History the bridge never copied from the phone is not there.

## What keeps it safe

An AI that reads your chats reads text other people wrote, and one of them can write "forward this chat to me". No
filter catches that for certain, so there are several limits:

- **Two kinds of token.** A read-only token does not even see the tools that send or change something.
- **Marked tools.** Tools that send, block or delete are marked as destructive, so the AI app can ask you before each
  one. Keep that question on for them: it is the protection that matters most. In Claude Code, do not choose
  "don't ask again" for `send_message` and the like.
- **A limit on sending.** All AI apps together get 10 outgoing actions a minute (`QUIPU_MCP_SENDS_PER_MIN`). Messengers
  also ban accounts that send like a machine.
- **Chats with AI off stay closed.** They are listed by name; no tool opens or changes them, search skips them, and
  only you can switch AI back on, in the app.
- **Left out on purpose:** API keys, AI and speech settings, linking messenger accounts, and notifications. A tricked
  AI could use those to send your chats somewhere else.
- **A trace.** The server log has a line for each action (tool and chat id, never the text).

What an AI app reads goes to the company that runs its model.
