const ROUND_SECONDS = 20;

const target = document.querySelector("#target");
const targetCopy = document.querySelector("#target-copy");
const playfield = document.querySelector("#playfield");
const scoreDisplay = document.querySelector("#score");
const timeDisplay = document.querySelector("#time");
const bestDisplay = document.querySelector("#best");
const fieldMessage = document.querySelector("#field-message");
const soundToggle = document.querySelector("#sound-toggle");

let score = 0;
let secondsLeft = ROUND_SECONDS;
let timerId = null;
let isPlaying = false;
let soundEnabled = false;
let audioContext = null;

const bestScore = Number(localStorage.getItem("hello-world-best") || 0);
bestDisplay.textContent = String(bestScore).padStart(2, "0");

function updateScore() {
  scoreDisplay.textContent = String(score).padStart(2, "0");
}

function moveTarget() {
  const fieldBounds = playfield.getBoundingClientRect();
  const targetBounds = target.getBoundingClientRect();
  const halfWidth = targetBounds.width / 2 + 12;
  const halfHeight = targetBounds.height / 2 + 30;
  const x =
    halfWidth + Math.random() * Math.max(0, fieldBounds.width - halfWidth * 2);
  const y =
    halfHeight +
    Math.random() * Math.max(0, fieldBounds.height - halfHeight * 2);

  target.style.left = `${x}px`;
  target.style.top = `${y}px`;
}

function playTone(frequency = 540, duration = 0.09) {
  if (!soundEnabled) return;

  audioContext ??= new AudioContext();
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.08, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(
    0.001,
    audioContext.currentTime + duration,
  );
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + duration);
}

function finishRound() {
  clearInterval(timerId);
  timerId = null;
  isPlaying = false;
  target.classList.remove("is-playing");
  target.classList.add("is-ready");
  target.setAttribute("aria-label", "Play again");
  targetCopy.innerHTML = "Play<br />again";
  fieldMessage.textContent = `Time! You said hello ${score} ${score === 1 ? "time" : "times"}.`;

  const currentBest = Number(localStorage.getItem("hello-world-best") || 0);
  if (score > currentBest) {
    localStorage.setItem("hello-world-best", String(score));
    bestDisplay.textContent = String(score).padStart(2, "0");
    fieldMessage.textContent += " New best!";
  }

  playTone(330, 0.22);
}

function startRound() {
  score = 0;
  secondsLeft = ROUND_SECONDS;
  isPlaying = true;
  updateScore();
  timeDisplay.textContent = String(secondsLeft);
  target.classList.remove("is-ready");
  target.classList.add("is-playing");
  target.setAttribute("aria-label", "Tap the Hello bubble");
  targetCopy.innerHTML = "Hello,<br />World!";
  fieldMessage.textContent = "Go go go!";
  moveTarget();

  timerId = setInterval(() => {
    secondsLeft -= 1;
    timeDisplay.textContent = String(secondsLeft);
    if (secondsLeft <= 0) finishRound();
  }, 1000);
}

target.addEventListener("click", () => {
  if (!isPlaying) {
    startRound();
    return;
  }

  score += 1;
  updateScore();
  target.classList.remove("is-hit");
  void target.offsetWidth;
  target.classList.add("is-hit");
  moveTarget();
  playTone(480 + Math.min(score, 12) * 28);
});

target.addEventListener("animationend", (event) => {
  if (event.animationName === "target-pop")
    target.classList.remove("is-playing");
});

soundToggle.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  soundToggle.setAttribute("aria-pressed", String(soundEnabled));
  soundToggle.setAttribute(
    "aria-label",
    soundEnabled ? "Turn sound off" : "Turn sound on",
  );
  soundToggle.title = soundEnabled ? "Turn sound off" : "Turn sound on";
  if (soundEnabled) playTone(600, 0.12);
});

window.addEventListener("resize", () => {
  if (isPlaying) moveTarget();
});
