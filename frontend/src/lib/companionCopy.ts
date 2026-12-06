/**
 * Generated_Copy for the Phase 9 companion surfaces (Chat and Voice Assistant). Fixed, identifier-free
 * English strings; no message, memory, or profile content is ever interpolated here.
 * The Safety_Notice and emergency statement satisfy Requirements 13.1–13.3 and are shared by both screens.
 */
export const SAFETY_NOTICE_TITLE = 'A gentle reminder'
export const SAFETY_NOTICE =
  'Bunny is a supportive companion, not a clinician, and does not give medical advice. It does not prescribe or diagnose.'
export const EMERGENCY_STATEMENT = 'In an emergency, contact your local emergency services right away.'

export const UNAVAILABLE_TITLE = 'Chat is not available right now'
export const UNAVAILABLE_BODY =
  'The Bunny assistant has not been set up for this Bloomly server, so messages cannot be sent. Anything you type stays here.'
export const CHECKING_AVAILABILITY = 'Checking whether chat is available…'

export const PENDING_TEXT = 'Bunny is thinking…'
export const REPLY_ANNOUNCEMENT_PREFIX = 'Bunny replied:'
export const EMPTY_CHAT_TEXT = 'No messages yet. Write a message below to start a conversation.'
export const LOADING_CHATS = 'Loading your chats…'

export const MESSAGES_LABEL = 'Messages'
export const COMPOSER_LABEL = 'Message Bunny'
export const COMPOSER_HINT = 'Press Enter to send. Press Shift+Enter for a new line.'
export const SEND_LABEL = 'Send message'
export const SWITCHER_LABEL = 'Conversation'
export const NEW_CHAT_LABEL = 'New chat'
export const RETRY_LABEL = 'Try again'

/* Voice Assistant panel (Requirement 5). No audio is recorded or stored. */
export const VOICE_START_LABEL = 'Start voice input'
export const VOICE_STOP_LABEL = 'Stop voice input'
export const VOICE_LISTENING = 'Listening…'
export const VOICE_IDLE = 'Tap the microphone to speak. Nothing is recorded or stored.'
export const VOICE_CAPTIONS_LABEL = 'Live captions'
export const VOICE_UNSUPPORTED = 'Voice input is not available in this browser. You can type your message instead.'
export const VOICE_DRAFT_LABEL = 'Your message'
export const VOICE_DRAFT_HINT = 'Check the text and edit it if needed. Nothing is sent until you press Send.'
export const VOICE_SEND_LABEL = 'Send'
export const VOICE_ERROR_BLOCKED = 'Microphone access was blocked. You can allow it in your browser settings or type your message instead.'
export const VOICE_ERROR_FAILED = 'Voice input stopped. You can try the microphone again or type your message instead.'
/* Remember This (Requirements 7.8 and 13.6). Fixed strings; memory text is never interpolated here. */
export const MEMORY_CONTEXT_NOTICE_TITLE = 'What Bunny can see'
export const MEMORY_CONTEXT_NOTICE =
  'Only memories marked "Use as context" may be sent to Bunny, and only together with a chat message you choose to send. Nothing is sent without your action.'
export const MEMORY_PERSONAL_NOTE = 'Memories are personal notes for you, not medical records.'
export const MEMORY_CONTEXT_ON = 'Used as context'
export const MEMORY_CONTEXT_OFF = 'Not used as context'
export const MEMORY_CONTEXT_CHECKBOX = 'Use as context for Bunny'
export const MEMORY_CONTEXT_CHECKBOX_HINT =
  'When checked, this memory may be sent to Bunny with a chat message you send. It is off unless you turn it on.'
export const MEMORY_SEARCH_LABEL = 'Search memories'
export const MEMORY_SEARCH_HINT = 'Matches memory text and tags.'
/* Chat_Context notice for Chat and Voice Assistant (Requirement 8.7). Mirrors the allow-list in lib/chatContext.ts. */
export const CHAT_CONTEXT_NOTICE_TITLE = 'What Bunny receives'
export const CHAT_CONTEXT_NOTICE =
  'When you send a message, Bunny receives that message, up to your last 10 messages in this chat, and the memories you marked "Use as context". Bunny never receives your Private Vault, medical history, medicines, lab results, or account password.'
