import type { Metadata } from "next";
import type { ReactNode } from "react";
import { HelpFigure } from "@/components/help/HelpFigure";
import {
  ANCHOR_OFFSET,
  GuidePage,
  GuideSection,
  Ui,
  sectionNumber,
  type ContentsEntry,
} from "@/components/help/HelpGuide";
import { TextLink } from "@/components/ui/TextLink";
import { HELP_FIGURES } from "@/lib/help/itemGuide";

export const metadata: Metadata = { title: "Teacher guide" };

/**
 * The guide's sections, in the order a teacher needs them. The ids are what other pages link to,
 * so they do not change when a title does: `banks` and `items` are the quiz and question sections.
 */
const SECTIONS = [
  { id: "sign-in", title: "Sign up and sign in" },
  { id: "banks", title: "Create a quiz" },
  { id: "ai-import", title: "Import questions with AI" },
  { id: "items", title: "Write questions" },
  { id: "classes", title: "Create a class and invite students" },
  { id: "assign", title: "Assign a quiz" },
  { id: "live", title: "Start a live session" },
  { id: "reports", title: "Read the reports" },
  { id: "practice", title: "Share a quiz for practice" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

const CONTENTS: ContentsEntry[] = SECTIONS.map(({ id, title }) => ({ id, title }));

function Section({ id, children }: { id: SectionId; children: ReactNode }) {
  const index = SECTIONS.findIndex((section) => section.id === id);
  return (
    <GuideSection
      id={id}
      number={sectionNumber(index)}
      title={SECTIONS[index]!.title}
      className="measure flex flex-col gap-4 leading-relaxed text-ink-1"
    >
      {children}
    </GuideSection>
  );
}

/**
 * One topic inside a section, with an id of its own for a screen to link to. Not a `section`:
 * nineteen more named regions would bury the eight that matter to a screen reader.
 */
function Topic({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div
      id={id}
      data-help-topic
      className={`${ANCHOR_OFFSET} mt-4 flex flex-col gap-2 border-t border-line pt-5 first:mt-0`}
    >
      <h3 className="text-lg font-semibold text-ink-1">{title}</h3>
      {children}
    </div>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return (
    <ol className="flex list-decimal flex-col gap-2 pl-6 marker:font-mono marker:text-sm marker:text-ink-2">
      {children}
    </ol>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-2 pl-6 marker:text-ink-2">{children}</ul>;
}

export default function InstructorGuide() {
  return (
    <GuidePage
      title="Teacher guide"
      lead={
        <p>
          For how each format is scored, see the{" "}
          <TextLink href="/help/items" kind="inline">
            question guide
          </TextLink>
          .
        </p>
      }
      contents={CONTENTS}
    >
      <Section id="sign-in">
        <Topic id="sign-up" title="Create your account">
          <p>
            Open <Ui>Start your free trial</Ui> on the home page and choose <Ui>I teach</Ui>.
          </p>
          <p>You are signed in at once, in a workspace no other teacher can see.</p>
          <p>
            Confirm your address from the email that follows. It is what lets you back in if you
            forget your password.
          </p>
        </Topic>
        <Topic id="password" title="Sign in, or reset your password">
          <List>
            <li>
              Forgot it? Press <Ui>Forgot your password?</Ui>, then <Ui>Email me a sign-in link</Ui>
              . The link signs you in and asks for a new password.
            </li>
            <li>
              <Ui>Sign in with an emailed link instead</Ui> signs you in without a password.
            </li>
            <li>
              Change your password under <Ui>Account</Ui>.
            </li>
            <li>
              If no email arrives, check the spelling. The form never says whether an address has an
              account.
            </li>
          </List>
        </Topic>
        <Topic id="colleagues" title="Share a workspace with colleagues">
          <p>
            To share quizzes, classes and results, work in one workspace. Invite a colleague by
            email from <Ui>Workspace</Ui>. If you are joining theirs, ask for the invitation before
            you sign up.
          </p>
        </Topic>
      </Section>

      <Section id="banks">
        <p>
          A quiz holds your questions and case studies. Create one under <Ui>New quiz</Ui> on your
          library.
        </p>
        <Topic id="folders" title="Folders, tags and search">
          <p>Sort a large quiz into folders, tag questions, and search by text or tag.</p>
        </Topic>
      </Section>

      <Section id="ai-import">
        <p>
          Claude copies the questions in your documents into a quiz. An import never writes an
          answer or a rationale. If a quiz has no <Ui>Import with AI</Ui>, it is not turned on for
          your workspace.
        </p>
        <Steps>
          <li>
            In a quiz, press <Ui>Import with AI</Ui>.
          </li>
          <li>Choose up to 5 documents: PDF, Word .docx, Markdown or text.</li>
          <li>
            Confirm you may use the content and that it has no real patient information, then press{" "}
            <Ui>Upload and read</Ui>.
          </li>
          <li>
            Keep the tab open while it reads. If a file cannot be read, remove it. Then press{" "}
            <Ui>Review the questions</Ui>.
          </li>
        </Steps>
        <Topic id="ai-import-review" title="Review what it found">
          <List>
            <li>
              <Ui>Ready</Ui>: imports as it is.
            </li>
            <li>
              <Ui>Needs an answer</Ui>: the document marks no answer.
            </li>
            <li>
              <Ui>Needs a fix</Ui>: something did not read cleanly. The card says what.
            </li>
            <li>
              <Ui>Not importable</Ui>: not an NGN question, such as a discussion prompt. It is left
              out.
            </li>
          </List>
          <p>
            <Ui>Show source</Ui> puts the question&apos;s part of the document beside it, with its
            bold, underline and highlight. A PDF shows the opening words and the pages it was read
            from. <Ui>Drop</Ui> leaves a question out. <Ui>Change type</Ui> reads it again as
            another format, which uses some of the monthly allowance.
          </p>
          <HelpFigure
            figure={HELP_FIGURES.aiImportReview}
            caption="Three questions that each need something before the import."
          />
        </Topic>
        <Topic id="ai-import-fix" title="Add a missing answer">
          <p>
            Press <Ui>Edit</Ui> on the question, mark the answer and press <Ui>Save</Ui>. It is then
            Ready. <Ui>Save and go to the next one</Ui> opens the next question that needs
            attention.
          </p>
          <p>
            A case study lists each step that has no answer. Press <Ui>Add the key to step 3</Ui>,
            mark it and save; the case study is Ready once every step has its answer. If its patient
            record could not be read, <Ui>Split into separate questions</Ui> keeps its six questions
            on their own.
          </p>
        </Topic>
        <Topic id="ai-import-finish" title="Import or discard">
          <p>
            Once nothing needs an answer or a fix, <Ui>Import</Ui> says what will be added and, once
            you confirm, adds every kept question to the quiz as a draft, all at once.{" "}
            <Ui>Drop the 3 that need attention</Ui> drops whatever still holds it back. Write a
            rationale, or press <Ui>Suggest a rationale</Ui>, and publish each as usual.{" "}
            <Ui>Discard this import</Ui> keeps nothing. Either way the uploaded files are deleted.
            An import left for 7 days is deleted.
          </p>
        </Topic>
        <Topic id="ai-import-limits" title="Limits">
          <List>
            <li>An import flags a missing answer or rationale for you and never makes one up.</li>
            <li>Pictures are not imported. A question that needs one is flagged.</li>
            <li>
              Your workspace has one monthly AI allowance for importing and drafting. The upload
              page shows what is left.
            </li>
            <li>One import holds up to 5 files, 100 PDF pages and 150 questions.</li>
          </List>
        </Topic>
      </Section>

      <Section id="items">
        <Steps>
          <li>
            In a quiz, press <Ui>New question</Ui> and pick a format.
          </li>
          <li>Write the question text, the choices and the answer.</li>
          <li>Write the rationale: why the answer is right.</li>
          <li>
            Press <Ui>Save draft</Ui> to keep your work, or <Ui>Publish</Ui> when it is ready.
          </li>
        </Steps>
        <Topic id="publish" title="Drafts and publishing">
          <List>
            <li>Only published questions go into live sessions, assignments and practice.</li>
            <li>
              Publishing needs a general rationale. The editor lists anything missing under{" "}
              <Ui>Problems to fix</Ui>.
            </li>
            <li>
              Quality warnings, such as a select-all-that-apply question with every option correct,
              are advice and never block you.
            </li>
          </List>
        </Topic>
        <Topic id="suggest-rationale" title="Suggest a rationale">
          <p>
            Once the question&apos;s answer is marked and saved, press <Ui>Suggest a rationale</Ui>{" "}
            beside the <Ui>Rationale</Ui> box. Claude explains the answer you set and never changes
            it. If it cannot explain your answer, it says so instead.
          </p>
          <List>
            <li>
              Each suggestion shows with <Ui>Use</Ui>, <Ui>Edit</Ui> and <Ui>Dismiss</Ui>.{" "}
              <Ui>Use all</Ui> takes every one.
            </li>
            <li>It fills only empty boxes, never one you have written in.</li>
            <li>
              Nothing is saved until you press <Ui>Save draft</Ui> or <Ui>Publish</Ui>.
            </li>
            <li>
              Text you keep is marked <Ui>Drafted with AI</Ui>. Students never see the mark.
            </li>
            <li>Each suggestion counts towards your workspace&apos;s monthly AI allowance.</li>
          </List>
        </Topic>
        <Topic id="write-variant" title="Write a variant">
          <p>
            On a question you trust, open <Ui>More</Ui> beside <Ui>Publish</Ui> and press{" "}
            <Ui>Write a variant</Ui>. Claude writes a new draft question of the same type, testing
            the same thing with a different client and presentation, with its own answer key and
            rationale. The question you started from is never changed.
          </p>
          <List>
            <li>
              The variant is a draft in the same quiz and folder, with the same clinical judgment
              step, tags and scoring rule. It says which question it was written from.
            </li>
            <li>
              It is marked <Ui>Answer key not confirmed</Ui> and cannot be published until you check
              the key and press <Ui>Confirm answer key</Ui>. Opening or saving it never confirms it.
            </li>
            <li>
              Its text is marked <Ui>Drafted with AI</Ui>. A variant that repeats too much of the
              original&apos;s stem is flagged <Ui>Very close to the original</Ui>.
            </li>
            <li>
              It works for multiple choice, select all that apply, select N, matrix and drop-down
              questions on their own. Other formats say <Ui>Not available for this type yet</Ui>,
              and a case study step has no variant.
            </li>
            <li>Each variant counts towards your workspace&apos;s monthly AI allowance.</li>
          </List>
        </Topic>
        <Topic id="history" title="History, duplicate and archive">
          <p>
            Every question keeps its version history, and can be duplicated, archived and restored.
          </p>
        </Topic>
        <Topic id="case-studies" title="Case studies">
          <p>
            In a quiz, type a <Ui>Case study title</Ui> and press <Ui>Create case study</Ui>. Then
            write the patient record, and add one question for each of the six clinical judgment
            steps.
          </p>
        </Topic>
      </Section>

      <Section id="classes">
        <p>
          Create a class under <Ui>Classes</Ui>.
        </p>
        <Topic id="invite" title="Invite link and QR code">
          <p>
            A student opens the link, types their name and email address and chooses a password.
            They are on the roster at once; confirming their address can wait.
          </p>
        </Topic>
        <Topic id="class-code" title="Class code">
          <p>
            A student who has an account, or creates one first, types it under <Ui>Join a class</Ui>
            .
          </p>
        </Topic>
        <Topic id="time-zone" title="Time zone">
          <p>
            Set it under <Ui>Settings</Ui> on the class page. Open and close times show in the
            class&apos;s time zone, for you and your students.
          </p>
        </Topic>
        <Topic id="class-progress" title="Progress">
          <p>
            Under <Ui>Progress</Ui> on the class page, each student has a row: their overall
            percent, how many live sessions they attended, and a cell for every live session and
            assignment. A live session counts for the class when you start it from the class
            page&apos;s <Ui>Start a live session</Ui>, or choose the class under{" "}
            <Ui>For a class</Ui> on a quiz. Students signed in to the class are counted; guests are
            not. Scores show once a live session ends and once an assignment closes. Select a
            student&apos;s name for their own page, with their weakest clinical judgment steps
            first.
          </p>
        </Topic>
        <Topic id="class-trend" title="Over time">
          <p>
            Under <Ui>Progress</Ui>, <Ui>Over time</Ui> shows how the class is doing at each
            clinical judgment step, one column per live session and closed assignment, oldest first.
            Each step says its first and latest figure and how far it has moved, and the step that
            is lowest now is named above them. A figure from fewer than 5 students is marked{" "}
            <Ui>few answers</Ui> and left out of the change. Select{" "}
            <Ui>Show the figures as a table</Ui> to read every figure.{" "}
            <Ui>By client needs category</Ui> lists the eight categories and <Ui>No category</Ui>,
            weakest first; one the class has not answered a question in says{" "}
            <Ui>Not covered yet</Ui>. Trends appear after two live sessions or assignments.{" "}
            <Ui>Download over time CSV</Ui> has the same figures.
          </p>
        </Topic>
        <Topic id="remove" title="Remove a student">
          <p>
            A removed student cannot rejoin with the link or code they have. To stop both working
            for everyone, replace the link under <Ui>Settings</Ui>: the class code and QR code
            change too.
          </p>
          <p>
            A student can also leave a class from their account. They drop off the roster, their
            past answers stay in your reports with the students you removed, and they can rejoin
            with the class code.
          </p>
        </Topic>
      </Section>

      <Section id="assign">
        <Steps>
          <li>
            In a quiz or a case study, press <Ui>Assign</Ui>.
          </li>
          <li>Choose the class, and when the assignment opens and closes.</li>
          <li>
            Choose how many attempts each student has: 1 by default, up to 3. The best attempt
            counts.
          </li>
        </Steps>
        <p>
          <Ui>Shuffle answer options</Ui> reorders options for each student where the format allows
          it.
        </p>
        <Topic id="assign-students" title="What students see">
          <List>
            <li>
              The assignment is under <Ui>Open assignments</Ui> on their home. Answers save as they
              go, and they can resume on any device.
            </li>
            <li>Scores, answers and rationales stay hidden until the assignment closes.</li>
            <li>An attempt still open at the close is submitted with what it saved.</li>
          </List>
        </Topic>
        <Topic id="assign-close" title="Close time">
          <p>Once an assignment has closed, its close time cannot move.</p>
        </Topic>
        <Topic id="reminders" title="Email reminders">
          <p>
            When email is set up for your site, students get a reminder when an assignment opens and
            a day before it closes. Anyone who has already submitted is skipped.
          </p>
        </Topic>
      </Section>

      <Section id="live">
        <Steps>
          <li>
            In a quiz or a case study, choose <Ui>Teacher-paced</Ui> or <Ui>Student-paced</Ui> and
            press <Ui>Start a live session</Ui>.
          </li>
          <li>Put the lobby on the projector. Students join from it, no account needed.</li>
          <li>
            For the projector, press <Ui>Open in a new window</Ui> or{" "}
            <Ui>Present on this screen</Ui> in the lobby: that view shows no controls. On this
            screen, Space or the right arrow key takes the next step, and Esc goes back to the
            controls. No key ends the live session: end it from the controls.
          </li>
          <li>
            Set <Ui>Time per question</Ui> if you want a timer, then press <Ui>Start</Ui>.
          </li>
        </Steps>
        <Topic id="pacing" title="Teacher-paced and student-paced">
          <List>
            <li>
              <Ui>Teacher-paced</Ui>: you move the class on. Press <Ui>Next question</Ui>, or pick
              any question on the strip to skip ahead or go back.
            </li>
            <li>
              <Ui>Student-paced</Ui>: each phone moves through the quiz alone, and you watch a
              progress board.
            </li>
          </List>
        </Topic>
        <Topic id="live-results" title="Results and answers">
          <List>
            <li>
              Teacher-paced results build as students answer, with nothing marked correct, so the
              screen is safe to project. <Ui>Hide results</Ui> takes them off the screen.
            </li>
            <li>
              <Ui>Show answer</Ui> sends the answer and rationale to every phone. In a student-paced
              live session, <Ui>Show answers</Ui> opens every question&apos;s answer at once.
            </li>
          </List>
          <HelpFigure
            figure={HELP_FIGURES.liveResults}
            caption="Live results before the answer is shown."
          />
        </Topic>
        <Topic id="timer" title="Timer">
          <p>
            When the timer runs out the question stops taking answers. The live session does not
            move on.
          </p>
        </Topic>
      </Section>

      <Section id="reports">
        <List>
          <li>
            <Ui>Live sessions</Ui>: press <Ui>Open the report</Ui> after you end a live session.
            Earlier ones are under <Ui>Live sessions</Ui>.
          </li>
          <li>
            <Ui>Assignments</Ui>: <Ui>View progress</Ui> shows who has started and submitted while
            the assignment is open, with no scores. <Ui>View report</Ui> has the scores after it
            closes.
          </li>
          <li>
            Read a report by <Ui>Students</Ui>, <Ui>Questions</Ui> or{" "}
            <Ui>Clinical judgment steps</Ui>. <Ui>Download CSV</Ui> exports it.
          </li>
        </List>
        <Topic id="question-results" title="How each question did">
          <p>
            Once a live session ends or an assignment closes, each question on the quiz page shows
            its answers and its <Ui>Average</Ui>: the percent of the points students scored on it.
            Each student counts once for each live session or assignment, with their first submitted
            attempt. Practice is never counted.
          </p>
          <p>
            A question that may need fixing says why in plain words, and <Ui>Needs a look</Ui> lists
            only those questions:
          </p>
          <List>
            <li>
              <Ui>Most students got this right</Ui>: the average is 90% or more.
            </li>
            <li>
              <Ui>Few students got this right</Ui>: the average is 30% or less.
            </li>
            <li>
              <Ui>Did not separate stronger from weaker students</Ui>: the separation is under 0.15.
            </li>
            <li>
              <Ui>A wrong answer was chosen more than the right one</Ui>: shown on the
              question&rsquo;s own page, which counts what each student chose.
            </li>
          </List>
          <p>
            Open a question to see its <Ui>Results</Ui> beside the editor: the split of full,
            partial and no marks, the separation, and how the answers fell, with the right answer
            marked <Ui>Correct</Ui> and the wrong answer chosen most named.
          </p>
          <p>
            <Ui>Separation</Ui> compares how students did on this question with how they did on the
            rest of the quiz in the same live session or assignment. It runs from &minus;1 to 1.
            From 0.3, students who did well overall clearly did better on this question. Near 0 or
            below, it did not tell them apart: it may be unclear, or its answer key may be wrong.
            Elsewhere this figure is called a point-biserial, or a discrimination index.
          </p>
          <p>
            Separation and the flags need 20 answers. Answers scored before you changed a
            question&rsquo;s answer key are not counted; changing its wording does not reset them.
          </p>
        </Topic>
      </Section>

      <Section id="practice">
        <p>
          In practice, students answer a quiz on their own and see the answer and rationale after
          each question. It is not graded.
        </p>
        <p>
          In the quiz, under <Ui>Practice</Ui>, choose <Ui>Share for practice</Ui>.
        </p>
        <p>
          Students find it under <Ui>Practice</Ui> on their home. <Ui>Stop sharing</Ui> closes it at
          once, including for students part-way through.
        </p>
        <Topic id="practice-answers" title="Practice shows the answers">
          <p>
            Students in that class can see the answers to a shared quiz, so do not grade them on its
            questions. If you assign from it, the form warns you how many answers the class can
            already see.
          </p>
        </Topic>
      </Section>
    </GuidePage>
  );
}
