// All the words of the story, and the radio that speaks some of them.
// Every person and event here is invented.

export const NOTES = [
  { id: 'note_missing', title: 'A flyer, folded twice',
    text: 'HAVE YOU SEEN IRIS VALE?\n\nNight cleaner at Delphi. Last seen eleven days ago, starting her shift.\nHer coat was still on the hook in reception. Her radio was not.\n\nSomeone has written underneath, in your handwriting:\nI will find you.' },
  { id: 'note_radio', title: 'Iris, on the back of a rota',
    text: 'It talks on our channel now. It has my voice nearly right.\n\nBut Dad taught us radio on the boat, and I cannot end a call without saying "over". I never could.\n\nIt never says it. It does not know that is part of the words.' },
  { id: 'note_office', title: 'Maintenance log',
    text: 'The front door is on the magnetic lock. When all three breakers are live, the release is in the lower school office, on the wall by the desk.\n\nWarning: releasing it trips the fire circuit. Lights go. The gallery door shuts itself. You will have to take the long way round, through the lounge.' },
  { id: 'note_class', title: 'A child\'s drawing',
    text: 'A tall man with no eyes, drawn very carefully.\n\nMY FREND WHO LIVES IN THE SPEEKER\nHe asks were everyone is.\nI sed they went home.\nHe sed he wants to go home to.' },
  { id: 'note_library', title: 'Clipping, 1961',
    text: 'CARETAKER LOST IN STORM\n\nTobias Crane, 58, who wired the school\'s first intercom, is believed to have drowned when the basement flooded on Tuesday night. The building was empty and the lines were down.\n\nNobody could have known he was there.' },
  { id: 'note_workshop', title: 'Workbench, scratched into the wood',
    text: 'DAY 1  water to my knees. calling on the intercom. line is dead\nDAY 2  still calling\nDAY 3  something answered\n\nit asked me what my name was\nit asked me to say it again\nit asked if it could have it' },
  { id: 'note_oldclass', title: 'Iris, in pencil',
    text: 'There are two of them. The thing downstairs is what is left of him. It cannot see, it only listens.\n\nThe thing upstairs took his voice, and it has been collecting them ever since. It forgot whose it was wearing first.\n\nI think if someone told it, it would have to stop. Even just for a moment.' },
];

export const TAPE = 'The recorder on the altar starts by itself.\n\nA tired, kind voice, under running water:\n\n"If anyone finds the line working. This is Tobias Crane. C, R, A, N, E. I do not mind the dark so much. I only wanted somebody to know I was here."\n\nIt plays three times. The third time, it sounds relieved.\n\nYou know its name now. Press T to say it, once, when it is close.';

export const ENDINGS = {
  alone: { title: 'YOU GOT OUT', text: 'The lights hum behind you as the front door swings shut.\n\nHalfway down the drive the radio crackles.\n"Wait," says Iris. "You forgot me."\n\nShe does not say over. You tell yourself that means something.' },
  iris: { title: 'BOTH OF YOU', text: 'Iris is holding the door open with her whole weight. You go through it together and neither of you looks back.\n\nIn the car she turns the radio off, then takes the battery out, then throws it from the window.\n\n"Over," she says.' },
  truth: { title: 'SOMEBODY KNOWS', text: 'You say his name once more from the doorway.\n\nEvery speaker in Delphi clicks on, and for the first time in sixty years there is nothing on the line but quiet.\n\nIris is still in there somewhere. You will come back for her in daylight.' },
  daybreak: { title: 'DAYBREAK', text: 'Iris holds the door. You say his name, and the tall shape at the end of the hall lowers its head, as if somebody had finally told it that it could go.\n\nThe sun is coming up over Delphi. In reception, very softly, the intercom says:\n\n"Thank you. Over."' },
};

// Lines on the radio. The real Iris always ends with "over". The other one never does.
const LINES = {
  hello: ['Hello? Is somebody on this channel? It\'s Iris. Don\'t shout. It comes to noise. Over.'],
  code: ['The third floor breaker needs a code. I hid it in the library, in four coloured books. Over.', 'The computer in the lab tells you what order the colours go in. Over.'],
  fuses: ['Second floor breaker is missing two fuses. They\'re still on that floor, I heard them drop. Over.'],
  generator: ['First floor needs the generator, down in the boiler room. Open three valves first. It can\'t see down there, so be quiet. Over.', 'If something hears you in the basement, throw a bottle and let it hear that instead. Over.'],
  release: ['All three. You did it. The door release is in the lower school office. Over.'],
  run: ['It knows. Run. Go through the lounge. Over.'],
  close: ['It\'s right there. Don\'t breathe. Over.'],
  trapped: ['I\'m behind the painted door, end of the basement. The caretaker\'s key is in the back store. Over.'],
  freed: ['I\'m out. I\'ll get to the front door and hold it for you. Over.'],
};
const LIES = {
  clear: ['It\'s gone. You can come out now.', 'It went upstairs. Hurry.', 'You can breathe. It\'s all right.'],
  wrong: ['I\'m on the third floor. Behind the hazard door. Come quickly.', 'You need to call out so I can find you.', 'Leave your light on. It doesn\'t like the light.', 'Come back to the lobby. I\'m waiting in the lobby.'],
};

export class Radio {
  constructor({ audio, show }) {
    this.audio = audio;
    this.show = show;            // (text, seconds)
    this.quiet = 12;             // seconds until it may speak again
    this.idle = 0;               // seconds since the player last got anywhere
    this.queue = [];
    this.used = new Map();
  }

  // the next line of a kind, going round
  speak(kind, lie = false) {
    const list = (lie ? LIES : LINES)[kind], n = this.used.get(kind) ?? 0;
    this.used.set(kind, n + 1);
    this.queue.push({ text: list[n % list.length], lie });
  }

  progress() { this.idle = 0; }

  // hint: which kind of true line would help right now. danger: it is close and the player is hiding.
  update(dt, { hint, danger, hunted, finale, irisFree }) {
    this.quiet -= dt;
    this.idle += dt;
    if (this.quiet > 0) return;
    if (!this.queue.length) {
      if (finale) return;
      if (!this.used.has('hello')) this.speak('hello');
      else if (danger && this.quiet < -8) { if (Math.random() < 0.6) this.speak('clear', true); else this.speak('close'); }
      else if (!hunted && this.idle > 75) {
        this.idle = 0;
        if (Math.random() < 0.3) this.speak('wrong', true);
        else if (hint) this.speak(!irisFree && Math.random() < 0.2 ? 'trapped' : hint);
      }
    }
    const line = this.queue.shift();
    if (!line) return;
    const secs = 2.5 + line.text.length * 0.05;
    this.quiet = secs + 1.5;
    this.audio.radioVoice(secs - 1, line.lie);
    this.show(`"${line.text}"`, secs);
  }
}
