import { createRichAuthoring } from './rich-authoring.js';
import { csvMarkdownImage } from './csv-images.js';
import { sanitizeInlineSvg } from './svg-content.js';
import { PASSAGES_COLLECTION, referencesPassage, loadPassages, questionPromptHtml } from './comprehension.js';

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
    getAuth,
    GoogleAuthProvider,
    onAuthStateChanged,
    signInWithPopup,
    signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
    addDoc,
    arrayUnion,
    collection,
    deleteField,
    doc,
    getDocs,
    documentId,
    orderBy,
    startAfter,
    limit,
    and,
    or,
    getFirestore,
    onSnapshot,
    query,
    serverTimestamp,
    setDoc,
    updateDoc,
    where,
    writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const firebaseConfig = {
    apiKey: 'AIzaSyAYlezFn0tSSQHA-vRnJeBfJ-Om1YlDghk',
    authDomain: 'eschool-dev-4c6b4.firebaseapp.com',
    projectId: 'eschool-dev-4c6b4',
    storageBucket: 'eschool-dev-4c6b4.firebasestorage.app',
    messagingSenderId: '875648503944',
    appId: '1:875648503944:web:ea0d256e7aa977496f0f3d',
    measurementId: 'G-CF82P2M36M'
};

let comprehensionPassages = new Map();
const displayPrompt = question => questionPromptHtml(question, comprehensionPassages);

const COLLECTIONS = {
    questions: 'qb_questions_v1',
    reactions: 'qb_reactions_v1',
    lists: 'qb_lists_v1',
    taxonomy: 'qb_taxonomy_v1'
};

const TYPE_LABELS = {
    mcq: 'MCQ',
    true_false: 'True/False',
    fib: 'Fill in the Blank',
    short_answer: 'Short Answer'
};

const LABELS = ['A', 'B', 'C', 'D'];
const ONBOARDING_PROMPT_STORAGE_KEY = 'qb_hide_onboarding_prompt_v1';
const TEMPLATE_HEADERS = [
    'type',
    'class',
    'subject',
    'chapter',
    'topic',
    'difficulty',
    'question',
    'option_a',
    'option_b',
    'option_c',
    'option_d',
    'correct_options',
    'true_false_answer',
    'fib_banks',
    'short_answer',
    'language',
    'translated_question',
    'translated_answer',
    'translated_option_a',
    'translated_option_b',
    'translated_option_c',
    'translated_option_d',
    'sectionId',
    'verified',
    'explanation',
    'explanationUrl',
    'skill',
    'actfl_level',
    'actfl_sublevel',
    'actfl_mode',
    'translated_explanation'
];

const QUESTION_METADATA_VALUES = {
    skill: ['Listening', 'Speaking', 'Reading', 'Writing'],
    actfl_level: ['Novice', 'Intermediate', 'Advanced', 'Superior', 'Distinguished'],
    actfl_sublevel: ['Low', 'Mid', 'High'],
    actfl_mode: ['Interpersonal', 'Interpretive', 'Presentational']
};

const FORMULA_LIBRARY = [
    { id: 'math_frac', category: 'Mathematics', name: 'Fraction', latex: '\\frac{a}{b}' },
    { id: 'math_sqrt', category: 'Mathematics', name: 'Square Root', latex: '\\sqrt{x}' },
    { id: 'math_quadratic', category: 'Mathematics', name: 'Quadratic Formula', latex: 'x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}' },
    { id: 'math_mean', category: 'Mathematics', name: 'Mean', latex: '\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n} x_i' },
    { id: 'math_matrix', category: 'Mathematics', name: '2x2 Matrix', latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}' },
    { id: 'phys_newton2', category: 'Physics', name: "Newton's Second Law", latex: 'F = ma' },
    { id: 'phys_ke', category: 'Physics', name: 'Kinetic Energy', latex: 'KE = \\frac{1}{2}mv^2' },
    { id: 'phys_ohms', category: 'Physics', name: "Ohm's Law", latex: 'V = IR' },
    { id: 'phys_wave', category: 'Physics', name: 'Wave Equation', latex: 'v = f\\lambda' },
    { id: 'chem_gas_law', category: 'Chemistry', name: 'Ideal Gas Law', latex: 'PV = nRT' },
    { id: 'chem_ph', category: 'Chemistry', name: 'pH Definition', latex: '\\text{pH} = -\\log_{10}[\\text{H}^+]' },
    { id: 'chem_reaction', category: 'Chemistry', name: 'Reaction Arrow', latex: '\\rightarrow' }
];

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let questions = [];
let appliedFilters = null;
let questionPage = 0;
let questionPageCursors = [null];
let questionPageLast = null;
let questionPageHasNext = false;
let questionPageLoading = false;
let questionQueryVersion = 0;
let questionPageError = '';
let appliedPageSize = 20;
let reactions = new Map();
let lists = [];
let taxonomy = [];
let taxonomyById = new Map();
let activeQuestionId = null;
let activeEditor = null;
let savedSelectionRange = null;
let activeTarget = null;
let selectedTableCell = null;
let selectedArchiveIds = new Set();
let bulkArchivePreviewRows = [];
let bulkArchiveSaving = false;
let importRows = [];
let importPreviewCsv = null;
let importPreviewUserUid = null;
let importPreviewVersion = 0;
let unsubscribeLists = null;
let unsubscribeTaxonomy = null;
let toastTimer = null;

function isEligibleInputField(el) {
    if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return false;
    if (el.closest('#toolDialog') || el.closest('#onboardingPromptDialog') || el.closest('#importDialog')) return false;
    if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'submit' || el.type === 'button') return false;
    if (el.id === 'translationLang' || el.id === 'newListName') return false;
    if (el.classList.contains('fib-answers') || el.classList.contains('fib-label')) return true;
    if (el.classList.contains('translation-question') || el.classList.contains('translation-answer') || el.classList.contains('translation-option')) return true;
    if (el.closest('#answerEditor') || el.closest('.translation-card')) return true;
    return false;
}

function getEditorForRange(range) {
    if (!range) return null;
    try {
        const container = range.commonAncestorContainer;
        if (!container) return null;
        const el = container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement;
        const editor = el?.closest('.rich-editor');
        if (editor && editor.isConnected) {
            return editor;
        }
    } catch {
        return null;
    }
    return null;
}

function saveCurrentTarget(targetEl = null) {
    const activeEl = targetEl || document.activeElement;
    if (isEligibleInputField(activeEl)) {
        activeTarget = {
            type: 'input',
            element: activeEl,
            start: activeEl.selectionStart ?? activeEl.value.length,
            end: activeEl.selectionEnd ?? activeEl.value.length
        };
        activeEditor = activeEl;
        savedSelectionRange = null;
        return;
    }

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const editor = getEditorForRange(range);
        if (editor) {
            activeTarget = {
                type: 'rich',
                element: editor,
                range: range.cloneRange()
            };
            activeEditor = editor;
            savedSelectionRange = range.cloneRange();
            return;
        }
    }

    if (activeEl && activeEl.classList?.contains('rich-editor')) {
        activeEditor = activeEl;
        const range = document.createRange();
        range.selectNodeContents(activeEl);
        range.collapse(false);
        savedSelectionRange = range;
        activeTarget = { type: 'rich', element: activeEl, range };
    }
}

function saveCurrentSelection() {
    saveCurrentTarget();
}

function ensureSavedSelection() {
    if (activeTarget && activeTarget.type === 'input' && activeTarget.element?.isConnected) {
        activeEditor = activeTarget.element;
        return;
    }

    const existingEditor = (activeTarget && activeTarget.type === 'rich' && activeTarget.element?.isConnected)
        ? activeTarget.element
        : getEditorForRange(savedSelectionRange);

    if (existingEditor && existingEditor.isConnected) {
        activeEditor = existingEditor;
        if (!activeTarget || activeTarget.type !== 'rich' || activeTarget.element !== existingEditor) {
            const range = savedSelectionRange || document.createRange();
            if (!savedSelectionRange) {
                range.selectNodeContents(existingEditor);
                range.collapse(false);
                savedSelectionRange = range;
            }
            activeTarget = { type: 'rich', element: existingEditor, range };
        }
        return;
    }

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const selEditor = getEditorForRange(range);
        if (selEditor) {
            activeEditor = selEditor;
            savedSelectionRange = range.cloneRange();
            activeTarget = { type: 'rich', element: selEditor, range: savedSelectionRange };
            return;
        }
    }

    if (!activeEditor || !activeEditor.isConnected) {
        activeEditor = $('qPrompt');
    }
    if (activeEditor) {
        if (isEligibleInputField(activeEditor)) {
            activeTarget = {
                type: 'input',
                element: activeEditor,
                start: activeEditor.selectionStart ?? activeEditor.value.length,
                end: activeEditor.selectionEnd ?? activeEditor.value.length
            };
            savedSelectionRange = null;
        } else {
            const range = document.createRange();
            range.selectNodeContents(activeEditor);
            range.collapse(false);
            savedSelectionRange = range;
            activeTarget = { type: 'rich', element: activeEditor, range };
        }
    }
}

function restoreTargetFocus() {
    if (activeTarget && activeTarget.type === 'input' && activeTarget.element?.isConnected) {
        const input = activeTarget.element;
        input.focus();
        try {
            const pos = activeTarget.start ?? input.value.length;
            input.setSelectionRange(pos, pos);
        } catch {}
        return;
    }
    const editor = (activeTarget && activeTarget.type === 'rich' && activeTarget.element?.isConnected)
        ? activeTarget.element
        : (getEditorForRange(savedSelectionRange) || activeEditor);
    if (editor && editor.isConnected) {
        editor.focus();
        const range = activeTarget?.range || savedSelectionRange;
        if (range) {
            try {
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(range);
            } catch {}
        }
    }
}

const $ = (id) => document.getElementById(id);
const els = {
    syncStatus: $('syncStatus'),
    loginBtn: $('loginBtn'),
    logoutBtn: $('logoutBtn'),
    onboardingBtn: $('onboardingBtn'),
    newQuestionBtn: $('newQuestionBtn'),
    exportBtn: $('exportBtn'),
    importBtn: $('importBtn'),
    templatesBtn: $('templatesBtn'),
    listStatusFilter: $('listStatusFilter'),
    listFilter: $('listFilter'),
    questionGrid: $('questionGrid'),
    questionCount: $('questionCount'),
    activeUserLabel: $('activeUserLabel'),
    questionDialog: $('questionDialog'),
    questionForm: $('questionForm'),
    questionDialogTitle: $('questionDialogTitle'),
    answerEditor: $('answerEditor'),
    translationsContainer: $('translationsContainer'),
    toolDialog: $('toolDialog'),
    toolDialogTitle: $('toolDialogTitle'),
    toolDialogBody: $('toolDialogBody'),
    onboardingPromptDialog: $('onboardingPromptDialog'),
    importDialog: $('importDialog'),
    importListSelect: $('importListSelect'),
    importPreview: $('importPreview'),
    aiPromptText: $('aiPromptText'),
    listsContainer: $('listsContainer'),
    toast: $('toast')
};

const filterIds = ['searchInput', 'classFilter', 'subjectFilter', 'chapterFilter', 'topicFilter', 'difficultyFilter', 'typeFilter', 'likesFilter', 'dislikesFilter', 'visibilityFilter'];

if (window.mermaid) {
    window.mermaid.initialize({ startOnLoad: false, theme: 'default' });
}

const questionAuthoring = createRichAuthoring({
    selector: '#questionForm .rich-editor[contenteditable="true"], #questionForm textarea, #questionForm .translation-option',
    clean: sanitizeRich,
    onError: message => toast(message),
    onTarget: label => { $('questionEditorTarget').textContent = `${label} · Paste images directly at the cursor.`; }
});
$('questionFloatingToolbar').addEventListener('mousedown', event => {
    if (event.target.closest('button')) event.preventDefault();
});
$('questionFloatingToolbar').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.authorCommand) questionAuthoring.command(button.dataset.authorCommand);
    if (button.dataset.authorInsert) questionAuthoring.open(button.dataset.authorInsert);
});

bindEvents();
renderMetadataFilterOptions();
renderQuestionTaxonomyOptions();
renderPromptTaxonomyOptions();
renderPrompt();
promptOnboardingOnRefresh();
listenForTaxonomy();

onAuthStateChanged(auth, (user) => {
    if (currentUser?.uid !== user?.uid) invalidateImportPreview();
    currentUser = user;
    updateHeaderAuthActions();
    els.activeUserLabel.textContent = user ? user.displayName || user.email || 'Signed in' : 'Viewing published questions';
    $('visibilityFilter').value = user ? 'all' : 'published';
    listenForQuestions();
    listenForLists();
    render();
});

function bindEvents() {
    $('selectAllFilteredQuestions').addEventListener('change', event => {
        selectedArchiveIds = new Set(event.target.checked ? bulkArchiveCandidates().map(q => q.id) : []);
        render();
    });
    $('previewBulkArchiveBtn').addEventListener('click', previewBulkArchive);
    $('confirmBulkArchiveBtn').addEventListener('click', confirmBulkArchive);
    $('cancelBulkArchiveBtn').addEventListener('click', () => $('bulkArchiveDialog').close());
    $('bulkArchiveDialog').addEventListener('cancel', event => {
        if (bulkArchiveSaving) event.preventDefault();
    });
    els.questionGrid.addEventListener('change', event => {
        const id = event.target.dataset.archiveSelect;
        if (!id) return;
        if (event.target.checked) selectedArchiveIds.add(id);
        else selectedArchiveIds.delete(id);
        render();
    });
    els.loginBtn.addEventListener('click', async () => {
        await signInWithPopup(auth, new GoogleAuthProvider());
    });
    els.logoutBtn.addEventListener('click', () => signOut(auth));
    els.onboardingBtn.addEventListener('click', startOnboarding);
    els.newQuestionBtn.addEventListener('click', () => openQuestionDialog());
    els.exportBtn.addEventListener('click', exportFilteredCsv);
    els.importBtn.addEventListener('click', () => {
        renderImportListOptions();
        els.importDialog.showModal();
    });
    els.templatesBtn.addEventListener('click', downloadTemplateCsv);
    $('closeQuestionDialog').addEventListener('click', closeQuestionDialog);
    $('cancelQuestionBtn').addEventListener('click', closeQuestionDialog);
    $('archiveQuestionBtn').addEventListener('click', archiveActiveQuestion);
    els.questionForm.addEventListener('submit', saveQuestion);
    $('questionListSelect').addEventListener('change', () => {
        const creating = $('questionListSelect').value === '__new__';
        $('questionNewListField').hidden = !creating;
        $('questionNewListName').required = creating;
        if (creating) $('questionNewListName').focus();
    });
    $('qType').addEventListener('change', () => renderAnswerEditor());
    $('qFormat').addEventListener('change', setComprehensionMode);
    $('comprehensionQuestion').addEventListener('change', event => {
        comprehensionQuestions[comprehensionIndex] = collectQuestionContent();
        showComprehensionQuestion(Number(event.target.value));
    });
    $('addComprehensionQuestion').addEventListener('click', () => {
        if (comprehensionQuestions.length >= 100) return toast('A comprehension can contain up to 100 questions');
        comprehensionQuestions[comprehensionIndex] = collectQuestionContent();
        comprehensionQuestions.push({});
        showComprehensionQuestion(comprehensionQuestions.length - 1);
    });
    $('removeComprehensionQuestion').addEventListener('click', () => {
        if (comprehensionQuestions.length <= 2) return;
        comprehensionQuestions.splice(comprehensionIndex, 1);
        showComprehensionQuestion(Math.min(comprehensionIndex, comprehensionQuestions.length - 1));
    });
    $('qClass').addEventListener('change', () => {
        $('qSubject').value = '';
        $('qChapter').value = '';
        $('qTopic').value = '';
        renderQuestionTaxonomyOptions();
    });
    $('qSubject').addEventListener('change', () => {
        $('qChapter').value = '';
        $('qTopic').value = '';
        renderQuestionTaxonomyOptions();
    });
    $('qChapter').addEventListener('change', () => {
        $('qTopic').value = '';
        renderQuestionTaxonomyOptions();
    });
    $('addQuestionChapterBtn').addEventListener('click', addQuestionChapter);
    $('addQuestionTopicBtn').addEventListener('click', addQuestionTopic);
    $('newQuestionChapter').addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        addQuestionChapter();
    });
    $('newQuestionTopic').addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        addQuestionTopic();
    });
    $('addTranslationBtn').addEventListener('click', addTranslationBlock);
    $('closeToolDialog').addEventListener('click', () => {
        els.toolDialog.close();
        restoreTargetFocus();
    });
    $('cancelToolBtn').addEventListener('click', () => {
        els.toolDialog.close();
        restoreTargetFocus();
    });
    els.toolDialog.addEventListener('cancel', () => {
        restoreTargetFocus();
    });
    $('confirmToolBtn').addEventListener('click', confirmToolInsert);
    $('hiddenImageInput').addEventListener('change', insertSelectedImage);
    $('closeOnboardingPrompt').addEventListener('click', closeOnboardingPrompt);
    $('skipOnboardingBtn').addEventListener('click', closeOnboardingPrompt);
    $('startOnboardingPromptBtn').addEventListener('click', startPromptedOnboarding);
    $('closeImportDialog').addEventListener('click', () => els.importDialog.close());
    $('previewImportBtn').addEventListener('click', previewImport);
    $('csvPasteInput').addEventListener('input', () => {
        updateCsvLineCount();
        invalidateImportPreview();
    });
    updateCsvLineCount();
    $('confirmImportBtn').addEventListener('click', confirmImport);
    $('copyPromptBtn').addEventListener('click', copyPrompt);
    $('downloadTemplateBtn').addEventListener('click', downloadTemplateCsv);
    $('csvFileInput').addEventListener('change', loadCsvFile);
    $('createListBtn').addEventListener('click', createList);
    els.listStatusFilter.addEventListener('change', renderLists);
    $('clearFiltersBtn').addEventListener('click', clearFilters);

    ['pickMcqCount', 'pickFibCount', 'pickShortAnswerCount', 'pickTrueFalseCount', 'promptDifficulty', 'promptCustomRequirements', 'promptImagePaper', 'promptDetail'].forEach(id => {
        $(id).addEventListener('input', renderPrompt);
        $(id).addEventListener('change', renderPrompt);
    });
    $('promptClass').addEventListener('change', () => {
        $('promptSubject').value = '';
        $('promptChapter').value = '';
        $('promptTopic').value = '';
        renderPromptTaxonomyOptions();
        renderPrompt();
    });
    $('promptSubject').addEventListener('change', () => {
        $('promptChapter').value = '';
        $('promptTopic').value = '';
        renderPromptTaxonomyOptions();
        renderPrompt();
    });
    $('promptChapter').addEventListener('change', () => {
        $('promptTopic').value = '';
        renderPromptTaxonomyOptions();
        renderPrompt();
    });
    $('zeroQuestionTypesBtn').addEventListener('click', () => {
        ['pickMcqCount', 'pickFibCount', 'pickShortAnswerCount', 'pickTrueFalseCount'].forEach(id => { $(id).value = '0'; });
        renderPrompt();
    });
    $('promptTopic').addEventListener('change', renderPrompt);
    document.querySelectorAll('input[name="promptDiagramFormat"]').forEach(input => input.addEventListener('change', renderPrompt));
    $('addPromptChapterBtn').addEventListener('click', addPromptChapter);
    $('addPromptTopicBtn').addEventListener('click', addPromptTopic);
    $('newPromptChapter').addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        addPromptChapter();
    });
    $('newPromptTopic').addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        addPromptTopic();
    });
    $('applyFiltersBtn').addEventListener('click', applyQuestionFilters);
    $('questionDisplayMode').addEventListener('change', render);
    $('previousQuestionPage').addEventListener('click', () => loadQuestionPage(questionPage - 1));
    $('nextQuestionPage').addEventListener('click', () => {
        questionPageCursors[questionPage + 1] = questionPageLast;
        loadQuestionPage(questionPage + 1);
    });
    ['classFilter', 'subjectFilter', 'chapterFilter'].forEach(id => {
        $(id).addEventListener('change', () => {
            const descendants = {
                classFilter: ['subjectFilter', 'chapterFilter', 'topicFilter'],
                subjectFilter: ['chapterFilter', 'topicFilter'],
                chapterFilter: ['topicFilter']
            };
            descendants[id].forEach(childId => { $(childId).value = ''; });
            renderMetadataFilterOptions();
        });
    });

    document.querySelectorAll('.tab').forEach(tab => {
        tab.addEventListener('click', () => switchView(tab.dataset.view));
    });
    document.addEventListener('selectionchange', () => saveCurrentTarget());
    document.addEventListener('focusin', (event) => {
        if (isEligibleInputField(event.target)) {
            saveCurrentTarget(event.target);
        } else {
            const editor = event.target.closest('.rich-editor');
            if (editor) {
                activeEditor = editor;
                saveCurrentTarget(editor);
            }
        }
        const cell = event.target.closest('td, th');
        if (cell && cell.closest('.rich-editor')) {
            selectedTableCell = cell;
            showTableTools(cell);
        }
    });
    document.addEventListener('mouseup', (event) => {
        if (isEligibleInputField(event.target)) {
            saveCurrentTarget(event.target);
        } else if (event.target.closest('.rich-editor')) {
            saveCurrentTarget();
        }
    });
    document.addEventListener('keyup', (event) => {
        if (isEligibleInputField(event.target)) {
            saveCurrentTarget(event.target);
        } else if (event.target.closest('.rich-editor')) {
            saveCurrentTarget();
        }
    });
    document.addEventListener('input', (event) => {
        if (isEligibleInputField(event.target)) {
            saveCurrentTarget(event.target);
        } else if (event.target.closest('.rich-editor')) {
            saveCurrentTarget();
        }
    });
    document.addEventListener('select', (event) => {
        if (isEligibleInputField(event.target)) {
            saveCurrentTarget(event.target);
        }
    });
    document.addEventListener('click', (event) => {
        if (!event.target.closest('.table-tools') && !event.target.closest('td, th')) {
            hideTableTools();
        }
    });
    document.addEventListener('mousedown', (event) => {
        const toolbarButton = event.target.closest('.rich-toolbar button');
        if (!toolbarButton) {
            if (isEligibleInputField(event.target)) {
                saveCurrentTarget(event.target);
            }
            return;
        }

        if (isEligibleInputField(document.activeElement)) {
            saveCurrentTarget(document.activeElement);
        } else if (document.activeElement?.closest?.('.rich-editor')) {
            saveCurrentTarget();
        }

        const hasValidTarget = (activeTarget?.type === 'input' && activeTarget.element?.isConnected) ||
                               (activeTarget?.type === 'rich' && activeTarget.element?.isConnected);

        if (!hasValidTarget) {
            const toolbarEditorId = toolbarButton.closest('.rich-toolbar')?.dataset.toolbarFor;
            const toolbarEditor = toolbarEditorId ? $(toolbarEditorId) : null;
            if (toolbarEditor) {
                activeEditor = toolbarEditor;
                ensureSavedSelection();
            }
        }

        event.preventDefault();
    });
    document.addEventListener('click', (event) => {
        const toolbarButton = event.target.closest('.rich-toolbar button');
        if (!toolbarButton) return;

        const hasValidTarget = (activeTarget?.type === 'input' && activeTarget.element?.isConnected) ||
                               (activeTarget?.type === 'rich' && activeTarget.element?.isConnected);

        if (!hasValidTarget) {
            const toolbarEditorId = toolbarButton.closest('.rich-toolbar')?.dataset.toolbarFor;
            const toolbarEditor = toolbarEditorId ? $(toolbarEditorId) : null;
            if (toolbarEditor) {
                activeEditor = toolbarEditor;
                ensureSavedSelection();
            }
        }

        if (toolbarButton.dataset.command) {
            if (activeTarget?.type === 'rich' || (!activeTarget && activeEditor)) {
                applyEditorCommand(toolbarButton.dataset.command);
            }
        }
        if (toolbarButton.dataset.insert) {
            openTool(toolbarButton.dataset.insert);
        }
    });
}

function updateHeaderAuthActions() {
    const signedIn = !!currentUser;
    els.loginBtn.hidden = signedIn;
    els.logoutBtn.hidden = !signedIn;
    els.templatesBtn.hidden = !signedIn;
    els.importBtn.hidden = !signedIn;
    els.exportBtn.hidden = !signedIn;
    els.newQuestionBtn.hidden = !signedIn;
}

function startOnboarding() {
    if (!window.introJs) {
        toast('Guide is still loading. Try again in a moment.');
        return false;
    }
    if (els.onboardingPromptDialog.open) closeOnboardingPrompt();
    const tour = window.introJs.tour ? window.introJs.tour() : window.introJs();
    const importWasOpen = els.importDialog.open;
    const questionWasOpen = els.questionDialog.open;

    tour.setOptions({
        steps: getOnboardingSteps(),
        nextLabel: 'Next',
        prevLabel: 'Back',
        doneLabel: 'Done',
        hidePrev: true,
        showBullets: false,
        scrollToElement: true,
        exitOnOverlayClick: false
    });

    tour.onbeforechange((target) => prepareOnboardingStep(target));
    tour.oncomplete(() => finishOnboarding(importWasOpen, questionWasOpen));
    tour.onexit(() => finishOnboarding(importWasOpen, questionWasOpen));
    tour.start();
    return true;
}

function getOnboardingSteps() {
    return [
        {
            element: currentUser ? '#logoutBtn' : '#loginBtn',
            intro: currentUser
                ? 'You are signed in, so you can create lists, import questions, and save changes to Firestore.'
                : 'Start here: sign in with Google before creating lists or importing your own questions.'
        },
        {
            element: '#listsTab',
            intro: 'Open Lists when you want to group questions for a worksheet, exam, chapter, or revision set.'
        },
        {
            element: '#newListName',
            intro: 'Type a list name here. Use something concrete, like "IX Algebra Practice".'
        },
        {
            element: '#createListBtn',
            intro: 'Create the list. After it exists, it becomes available in question cards and the import dialog.'
        },
        {
            element: '#bankTab',
            intro: 'Return to the Bank to pick from existing questions.'
        },
        {
            element: '#questionGrid',
            intro: 'Existing questions show an "Add to list" dropdown on each card when you are signed in and have at least one list.'
        },
        {
            element: '#importBtn',
            intro: 'Use Import when you want to create many questions from CSV, including CSV generated by an AI assistant.'
        },
        {
            element: '.prompt-panel',
            intro: 'The AI prompt builder creates a CSV-ready instruction using the exact headers this app accepts.'
        },
        {
            element: '#copyPromptBtn',
            intro: 'Copy the prompt, paste it into your AI tool, and ask it to return only valid CSV.'
        },
        {
            element: '#csvPasteInput',
            intro: 'Paste the generated CSV here, or upload a CSV file above.'
        },
        {
            element: '#importListSelect',
            intro: 'Choose a list here to automatically add every imported question to that list.'
        },
        {
            element: '#previewImportBtn',
            intro: 'Preview checks the CSV and shows how many rows are valid before anything is saved.'
        },
        {
            element: '#confirmImportBtn',
            intro: 'Import Valid Rows saves the questions. If a list is selected, the imported questions are added there too.'
        }
    ];
}

function prepareOnboardingStep(target) {
    const selector = target?.id ? `#${target.id}` : '';
    const inImportDialog = target?.closest?.('#importDialog');

    if (selector === '#newListName' || selector === '#createListBtn') {
        closeDialogForTour(els.importDialog);
        closeDialogForTour(els.questionDialog);
        switchView('lists');
        return;
    }

    if (selector === '#bankTab' || selector === '#questionGrid' || selector === '#importBtn') {
        closeDialogForTour(els.importDialog);
        closeDialogForTour(els.questionDialog);
        switchView('bank');
        return;
    }

    if (inImportDialog) {
        closeDialogForTour(els.questionDialog);
        switchView('bank');
        renderImportListOptions();
        if (!els.importDialog.open) els.importDialog.show();
        document.querySelector('.prompt-panel')?.setAttribute('open', '');
    }
}

function finishOnboarding(importWasOpen, questionWasOpen) {
    if (!importWasOpen) closeDialogForTour(els.importDialog);
    if (!questionWasOpen) closeDialogForTour(els.questionDialog);
}

function closeDialogForTour(dialog) {
    if (dialog?.open) dialog.close();
}

function promptOnboardingOnRefresh() {
    if (localStorage.getItem(ONBOARDING_PROMPT_STORAGE_KEY) === 'true') return;
    window.setTimeout(() => {
        if (!els.onboardingPromptDialog.open) els.onboardingPromptDialog.showModal();
    }, 500);
}

function startPromptedOnboarding() {
    saveOnboardingPromptPreference();
    if (window.introJs) {
        els.onboardingPromptDialog.close();
        startOnboarding();
    } else {
        toast('Guide is still loading. Try again in a moment.');
    }
}

function closeOnboardingPrompt() {
    saveOnboardingPromptPreference();
    els.onboardingPromptDialog.close();
}

function saveOnboardingPromptPreference() {
    if ($('hideOnboardingPrompt').checked) {
        localStorage.setItem(ONBOARDING_PROMPT_STORAGE_KEY, 'true');
    }
}

function listenForQuestions() {
    applyQuestionFilters();
}

function applyQuestionFilters() {
    appliedFilters = Object.fromEntries(filterIds.map(id => [id, $(id).value.trim()]));
    appliedFilters.listIds = getSelectedListIds();
    appliedFilters.listMode = $('listFilterMode').value;
    appliedFilters.uid = currentUser?.uid || null;
    appliedPageSize = Math.min(50, Math.max(1, Number($('questionsPerPage').value) || 20));
    questionPageCursors = [null];
    selectedArchiveIds.clear();
    loadQuestionPage(0);
}

function buildQuestionConstraints(filters) {
    const constraints = [];
    for (const [input, field] of [['classFilter', 'classId'], ['subjectFilter', 'subjectId'], ['chapterFilter', 'chapterId'], ['topicFilter', 'topicId'], ['difficultyFilter', 'difficulty'], ['typeFilter', 'type']]) {
        if (filters[input]) constraints.push(where(field, '==', filters[input]));
    }
    const owned = filters.uid ? where('authorUid', '==', filters.uid) : null;
    const published = where('status', '==', 'published');
    if (filters.visibilityFilter === 'mine' || filters.visibilityFilter === 'archived') {
        if (!owned) throw new Error('Sign in to view your questions.');
        constraints.push(owned, filters.visibilityFilter === 'archived' ? where('status', '==', 'archived') : where('status', 'in', ['published', 'draft']));
    } else if (filters.visibilityFilter === 'all' && owned) {
        constraints.push(or(published, and(owned, where('status', '==', 'draft'))));
    } else constraints.push(published);
    if (filters.searchInput) constraints.push(where('authorName', '==', filters.searchInput));

    const ids = [...new Set(lists.filter(list => filters.listIds.includes(list.id)).flatMap(list => list.questionIds || []))];
    if (filters.listIds.length) {
        if (filters.listMode === 'include' && !ids.length) return null;
        if (ids.length) {
            // These limits keep the complete filter in Firestore, without downloading and filtering results.
            const maximum = filters.listMode === 'exclude' ? 10 : (filters.visibilityFilter === 'all' || filters.visibilityFilter === 'mine' ? 15 : 30);
            if (ids.length > maximum) throw new Error(`This list filter has ${ids.length} question IDs. Firestore supports up to ${maximum} for this query. Larger lists require server-maintained list membership on question documents.`);
            if (filters.listMode === 'exclude' && ['all', 'mine'].includes(filters.visibilityFilter)) throw new Error('Exclude lists currently requires Published or My Archived visibility due to Firestore query operator limits.');
            constraints.push(where(documentId(), filters.listMode === 'exclude' ? 'not-in' : 'in', ids));
        }
    }
    return constraints;
}

async function loadQuestionPage(page = 0) {
    if (page < 0 || !appliedFilters) return;
    const version = ++questionQueryVersion;
    questionPageLoading = true;
    questionPageError = '';
    questions = [];
    render();
    try {
        if (!appliedFilters.classFilter) {
            questionPage = 0;
            questionPageHasNext = false;
            return;
        }
        const constraints = buildQuestionConstraints(appliedFilters);
        const cursor = questionPageCursors[page];
        const snapshot = constraints === null ? { docs: [] } : await getDocs(query(
            collection(db, COLLECTIONS.questions), and(...constraints), orderBy(documentId()),
            ...(cursor ? [startAfter(cursor)] : []), limit(appliedPageSize + 1)
        ));
        if (version !== questionQueryVersion) return;
        const docs = snapshot.docs.slice(0, appliedPageSize);
        questionPage = page;
        questionPageLast = docs.at(-1) || null;
        questionPageHasNext = snapshot.docs.length > appliedPageSize;
        const loadedQuestions = docs.map(d => ({ id: d.id, ...d.data() }));
        const passages = await loadPassages(db, loadedQuestions);
        if (version !== questionQueryVersion) return;
        comprehensionPassages = passages;
        questions = loadedQuestions;
        try { await loadReactions(); } catch { reactions = new Map(); }
        els.syncStatus.textContent = 'Firestore page loaded';
    } catch (error) {
        if (version !== questionQueryVersion) return;
        questionPageError = error.message || 'Unable to load questions.';
        questionPage = page;
        questions = [];
        questionPageHasNext = false;
        els.syncStatus.textContent = 'Firestore query failed';
    } finally {
        if (version === questionQueryVersion) {
            questionPageLoading = false;
            render();
        }
    }
}

function questionTable(rows) {
    return `<div class="import-table-scroll"><table class="import-table"><thead><tr><th>Question</th><th>Taxonomy</th><th>Type / Difficulty</th><th>Answer</th><th>Actions</th></tr></thead><tbody>${rows.map(q => `<tr><td>${sanitizeRich(displayPrompt(q))}</td><td>${esc(['class', 'subject', 'chapter', 'topic'].map(type => taxonomyLabel(q, type)).join(' / '))}</td><td>${esc(TYPE_LABELS[q.type] || q.type)} / ${esc(q.difficulty || '')}</td><td>${answerHtml(q)}</td><td>${q.authorUid === currentUser?.uid ? `<button type="button" class="btn" data-edit="${esc(q.id)}">Edit</button>${q.status !== 'archived' && appliedFilters?.visibilityFilter === 'mine' ? `<label><input type="checkbox" data-archive-select="${esc(q.id)}" ${selectedArchiveIds.has(q.id) ? 'checked' : ''}> Select</label>` : ''}` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

function listenForLists() {
    if (unsubscribeLists) unsubscribeLists();
    if (!currentUser) {
        lists = [];
        renderListFilterOptions();
        renderImportListOptions();
        renderQuestionListOptions();
        renderLists();
        return;
    }
    const q = query(collection(db, COLLECTIONS.lists), where('ownerUid', '==', currentUser.uid));
    unsubscribeLists = onSnapshot(q, (snapshot) => {
        lists = snapshot.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => {
            const aTime = a.updatedAt?.toMillis?.() || 0;
            const bTime = b.updatedAt?.toMillis?.() || 0;
            return bTime - aTime;
        });
        renderListFilterOptions();
        renderImportListOptions();
        renderQuestionListOptions();
        renderLists();
        render();
    });
}

function listenForTaxonomy() {
    if (unsubscribeTaxonomy) unsubscribeTaxonomy();
    unsubscribeTaxonomy = onSnapshot(collection(db, COLLECTIONS.taxonomy), (snapshot) => {
        taxonomy = snapshot.docs.map(d => ({ id: d.id, ...d.data() })).sort(sortTaxonomyNodes);
        taxonomyById = new Map(taxonomy.map(node => [node.id, node]));
        renderMetadataFilterOptions();
        renderQuestionTaxonomyOptions();
        renderPromptTaxonomyOptions();
        renderPrompt();
        render();
    });
}

async function loadReactions() {
    reactions = new Map();
    if (!questions.length) return;
    const chunks = chunk(questions.map(q => q.id), 10);
    for (const ids of chunks) {
        const snap = await getDocs(query(collection(db, COLLECTIONS.reactions), where('questionId', 'in', ids)));
        snap.forEach(d => {
            const reaction = d.data();
            const current = reactions.get(reaction.questionId) || { likes: 0, dislikes: 0, mine: null };
            if (reaction.value === 'like') current.likes += 1;
            if (reaction.value === 'dislike') current.dislikes += 1;
            if (currentUser && reaction.userId === currentUser.uid) current.mine = reaction.value;
            reactions.set(reaction.questionId, current);
        });
    }
}

function render() {
    const visible = getFilteredQuestions();
    renderBulkArchiveSelection();
    els.questionCount.textContent = `${visible.length} question${visible.length === 1 ? '' : 's'}`;
    const table = $('questionDisplayMode').value === 'table';
    els.questionGrid.classList.toggle('table-view', table);
    els.questionGrid.innerHTML = questionPageLoading ? '<div class="empty-card">Loading questions…</div>'
        : questionPageError ? `<div class="empty-card">${esc(questionPageError)}</div>`
        : visible.length ? (table ? questionTable(visible) : visible.map(questionCard).join(''))
        : `<div class="empty-card">${appliedFilters?.classFilter ? 'No matching questions.' : 'Select a class and click Apply Filters.'}</div>`;
    $('questionPageLabel').textContent = `Page ${questionPage + 1} · ${visible.length} questions`;
    $('previousQuestionPage').disabled = questionPageLoading || questionPage === 0;
    $('nextQuestionPage').disabled = questionPageLoading || !questionPageHasNext;
    $('applyFiltersBtn').disabled = questionPageLoading;
    bindQuestionCardActions();
    renderMathAndDiagrams(els.questionGrid);
    renderLists();
}

function getFilteredQuestions() {
    return questions;
}

function parseOptionalNumber(value) {
    if (value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function getSelectedListIds() {
    return Array.from(els.listFilter.selectedOptions).map(option => option.value).filter(Boolean);
}

function renderMetadataFilterOptions() {
    renderSelectOptions('classFilter', promptTaxonomyOptions('class'), 'Select class');
    const classId = $('classFilter').value;
    renderSelectOptions('subjectFilter', classId ? promptTaxonomyOptions('subject', classId) : []);
    const subjectId = $('subjectFilter').value;
    renderSelectOptions('chapterFilter', subjectId ? promptTaxonomyOptions('chapter', subjectId) : []);
    const chapterId = $('chapterFilter').value;
    renderSelectOptions('topicFilter', chapterId ? promptTaxonomyOptions('topic', chapterId) : []);
    setPromptSelectVisibility('subjectFilter', Boolean(classId));
    setPromptSelectVisibility('chapterFilter', Boolean(subjectId));
    setPromptSelectVisibility('topicFilter', Boolean(chapterId));
    renderDatalistOptions('classList', taxonomyLabels('class'));
    renderDatalistOptions('subjectList', taxonomyLabels('subject'));
    renderDatalistOptions('chapterList', taxonomyLabels('chapter'));
    renderDatalistOptions('topicList', taxonomyLabels('topic'));
}

function renderQuestionTaxonomyOptions(selection = {}) {
    const classId = renderPromptSelectOptions('qClass', promptTaxonomyOptions('class'), 'Select class', selection.classId || '');
    const subjectOptions = classId ? promptTaxonomyOptions('subject', classId) : [];
    const subjectId = renderPromptSelectOptions('qSubject', subjectOptions, 'Select subject', selection.subjectId || '');
    const chapterOptions = subjectId ? promptTaxonomyOptions('chapter', subjectId) : [];
    const chapterId = renderPromptSelectOptions('qChapter', chapterOptions, 'Select chapter', selection.chapterId || '');
    const topicOptions = chapterId ? promptTaxonomyOptions('topic', chapterId) : [];
    renderPromptSelectOptions('qTopic', topicOptions, 'Select topic', selection.topicId || '');
    updateQuestionTaxonomyVisibility();
}

function updateQuestionTaxonomyVisibility() {
    setPromptSelectVisibility('qSubject', Boolean($('qClass').value));
    setPromptSelectVisibility('qChapter', Boolean($('qSubject').value));
    setPromptSelectVisibility('qTopic', Boolean($('qChapter').value));
    $('addQuestionChapterRow').hidden = !$('qSubject').value;
    $('addQuestionTopicRow').hidden = !$('qChapter').value;
}

function renderPromptTaxonomyOptions() {
    const classId = renderPromptSelectOptions('promptClass', promptTaxonomyOptions('class'), 'Select class', preferredPromptTaxonomyId('class', 'IX'));
    const subjectOptions = classId ? promptTaxonomyOptions('subject', classId) : [];
    const subjectId = renderPromptSelectOptions('promptSubject', subjectOptions, 'Select subject', preferredPromptTaxonomyId('subject', 'Mathematics', classId));
    const chapterOptions = subjectId ? promptTaxonomyOptions('chapter', subjectId) : [];
    const chapterId = renderPromptSelectOptions('promptChapter', chapterOptions, 'Select chapter');
    const topicOptions = chapterId ? promptTaxonomyOptions('topic', chapterId) : [];
    renderPromptMultiSelectOptions('promptTopic', topicOptions);
    updatePromptTaxonomyVisibility();
}

function promptTaxonomyOptions(type, parentId = '') {
    return taxonomy
        .filter(node => node.type === type && (!parentId || node.parentId === parentId))
        .map(node => ({ value: node.id, label: node.label }))
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));
}

function preferredPromptTaxonomyId(type, label, parentId = '') {
    const normalizedLabel = label.toLowerCase();
    return taxonomy.find(node =>
        node.type === type
        && node.label?.toLowerCase() === normalizedLabel
        && (!parentId || node.parentId === parentId)
    )?.id || '';
}

function renderPromptSelectOptions(id, options, placeholder, fallbackId = '') {
    const select = $(id);
    const selected = select.value || fallbackId;
    select.innerHTML = `<option value="">${esc(placeholder)}</option>${options.map(option => `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join('')}`;
    select.value = options.some(option => option.value === selected) ? selected : '';
    return select.value;
}

function renderPromptMultiSelectOptions(id, options) {
    const select = $(id);
    const selected = new Set(Array.from(select.selectedOptions).map(option => option.value));
    select.innerHTML = options.map(option => `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join('');
    Array.from(select.options).forEach(option => {
        option.selected = selected.has(option.value);
    });
    return Array.from(select.selectedOptions).map(option => option.value);
}

function updatePromptTaxonomyVisibility() {
    setPromptSelectVisibility('promptSubject', Boolean($('promptClass').value));
    setPromptSelectVisibility('promptChapter', Boolean($('promptSubject').value));
    setPromptSelectVisibility('promptTopic', Boolean($('promptChapter').value));
    $('addPromptChapterRow').hidden = !$('promptSubject').value;
    $('addPromptTopicRow').hidden = !$('promptChapter').value;
}

function setPromptSelectVisibility(id, isVisible) {
    const select = $(id);
    select.disabled = !isVisible;
    select.closest('.field').hidden = !isVisible;
}

async function addPromptChapter() {
    if (!currentUser) return toast('Sign in required to add a chapter');
    const classId = $('promptClass').value;
    const subjectId = $('promptSubject').value;
    const label = normalizeTaxonomyLabel($('newPromptChapter').value);
    if (!classId || !subjectId) return toast('Select class and subject first');
    if (!label) return toast('Enter a chapter name');
    const node = {
        id: taxonomyId('chapter', label, subjectId),
        type: 'chapter',
        label,
        parentId: subjectId,
        classId,
        subjectId,
        chapterId: taxonomyId('chapter', label, subjectId)
    };
    await savePromptTaxonomyNode(node);
    $('newPromptChapter').value = '';
    $('promptChapter').value = node.id;
    $('promptTopic').value = '';
    renderPromptTaxonomyOptions();
    renderPrompt();
    toast('Chapter added');
}

async function addPromptTopic() {
    if (!currentUser) return toast('Sign in required to add a topic');
    const classId = $('promptClass').value;
    const subjectId = $('promptSubject').value;
    const chapterId = $('promptChapter').value;
    const label = normalizeTaxonomyLabel($('newPromptTopic').value);
    if (!classId || !subjectId || !chapterId) return toast('Select class, subject, and chapter first');
    if (!label) return toast('Enter a topic name');
    const topicId = taxonomyId('topic', label, chapterId);
    const node = {
        id: topicId,
        type: 'topic',
        label,
        parentId: chapterId,
        classId,
        subjectId,
        chapterId,
        topicId
    };
    await savePromptTaxonomyNode(node);
    $('newPromptTopic').value = '';
    renderPromptTaxonomyOptions();
    Array.from($('promptTopic').options).forEach(option => {
        if (option.value === topicId) option.selected = true;
    });
    renderPrompt();
    toast('Topic added');
}

async function addQuestionChapter() {
    if (!currentUser) return toast('Sign in required to add a chapter');
    const classId = $('qClass').value;
    const subjectId = $('qSubject').value;
    const label = normalizeTaxonomyLabel($('newQuestionChapter').value);
    if (!classId || !subjectId) return toast('Select class and subject first');
    if (!label) return toast('Enter a chapter name');
    const chapterId = taxonomyId('chapter', label, subjectId);
    const node = {
        id: chapterId,
        type: 'chapter',
        label,
        parentId: subjectId,
        classId,
        subjectId,
        chapterId
    };
    await savePromptTaxonomyNode(node);
    $('newQuestionChapter').value = '';
    renderQuestionTaxonomyOptions({ classId, subjectId, chapterId });
    toast('Chapter added');
}

async function addQuestionTopic() {
    if (!currentUser) return toast('Sign in required to add a topic');
    const classId = $('qClass').value;
    const subjectId = $('qSubject').value;
    const chapterId = $('qChapter').value;
    const label = normalizeTaxonomyLabel($('newQuestionTopic').value);
    if (!classId || !subjectId || !chapterId) return toast('Select class, subject, and chapter first');
    if (!label) return toast('Enter a topic name');
    const topicId = taxonomyId('topic', label, chapterId);
    const node = {
        id: topicId,
        type: 'topic',
        label,
        parentId: chapterId,
        classId,
        subjectId,
        chapterId,
        topicId
    };
    await savePromptTaxonomyNode(node);
    $('newQuestionTopic').value = '';
    renderQuestionTaxonomyOptions({ classId, subjectId, chapterId, topicId });
    toast('Topic added');
}

async function savePromptTaxonomyNode(node) {
    await setDoc(doc(db, COLLECTIONS.taxonomy, node.id), {
        ...node,
        updatedAt: serverTimestamp()
    }, { merge: true });
    taxonomyById.set(node.id, node);
    taxonomy = Array.from(taxonomyById.values()).sort(sortTaxonomyNodes);
}

function taxonomyLabels(type) {
    return Array.from(new Set([
        ...taxonomy.filter(node => node.type === type).map(node => node.label),
        ...questions.map(q => {
            const path = normalizeQuestionTaxonomy(q);
            if (!path) return '';
            if (type === 'class') return path.classLabel;
            if (type === 'subject') return path.subjectLabel;
            if (type === 'chapter') return path.chapterLabel;
            return path.topicLabel;
        })
    ].map(value => String(value || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

function renderSelectOptions(id, options, placeholder = 'Any') {
    const select = $(id);
    const selected = select.value;
    select.innerHTML = `<option value="">${esc(placeholder)}</option>${options.map(option => `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join('')}`;
    select.value = options.some(option => option.value === selected) ? selected : '';
}

function renderDatalistOptions(id, values) {
    const datalist = $(id);
    if (!datalist) return;
    datalist.innerHTML = values.map(value => `<option value="${esc(value)}"></option>`).join('');
}

function normalizeQuestionTaxonomy(q) {
    const classLabel = taxonomyById.get(q.classId)?.label || q.className || '';
    const subjectLabel = taxonomyById.get(q.subjectId)?.label || q.subject || '';
    const chapterLabel = taxonomyById.get(q.chapterId)?.label || q.chapter || '';
    const topicLabel = taxonomyById.get(q.topicId)?.label || q.topic || '';
    if (!classLabel || !subjectLabel || !chapterLabel || !topicLabel) return null;
    const classId = q.classId || taxonomyId('class', classLabel);
    const subjectId = q.subjectId || taxonomyId('subject', subjectLabel, classId);
    const chapterId = q.chapterId || taxonomyId('chapter', chapterLabel, subjectId);
    const topicId = q.topicId || taxonomyId('topic', topicLabel, chapterId);
    return { classId, subjectId, chapterId, topicId, classLabel, subjectLabel, chapterLabel, topicLabel };
}

function taxonomyLabel(q, type) {
    const path = normalizeQuestionTaxonomy(q);
    if (!path) return '';
    if (type === 'class') return path.classLabel;
    if (type === 'subject') return path.subjectLabel;
    if (type === 'chapter') return path.chapterLabel;
    return path.topicLabel;
}

function buildTaxonomyPath(labels) {
    const classLabel = normalizeTaxonomyLabel(labels.className);
    const subjectLabel = normalizeTaxonomyLabel(labels.subject);
    const chapterLabel = normalizeTaxonomyLabel(labels.chapter);
    const topicLabel = normalizeTaxonomyLabel(labels.topic);
    const classId = taxonomyId('class', classLabel);
    const subjectId = taxonomyId('subject', subjectLabel, classId);
    const chapterId = taxonomyId('chapter', chapterLabel, subjectId);
    const topicId = taxonomyId('topic', topicLabel, chapterId);
    return {
        ids: { classId, subjectId, chapterId, topicId },
        nodes: [
            { id: classId, type: 'class', label: classLabel, parentId: '', classId },
            { id: subjectId, type: 'subject', label: subjectLabel, parentId: classId, classId, subjectId },
            { id: chapterId, type: 'chapter', label: chapterLabel, parentId: subjectId, classId, subjectId, chapterId },
            { id: topicId, type: 'topic', label: topicLabel, parentId: chapterId, classId, subjectId, chapterId, topicId }
        ]
    };
}

async function ensureTaxonomyPath(labels) {
    const path = buildTaxonomyPath(labels);
    const batch = writeBatch(db);
    path.nodes.forEach(node => {
        batch.set(doc(db, COLLECTIONS.taxonomy, node.id), {
            ...node,
            updatedAt: serverTimestamp()
        }, { merge: true });
    });
    await batch.commit();
    path.nodes.forEach(node => taxonomyById.set(node.id, node));
    taxonomy = Array.from(taxonomyById.values()).sort(sortTaxonomyNodes);
    return path.ids;
}

function taxonomyPathCacheKey(labels) {
    return [
        labels.className,
        labels.subject,
        labels.chapter,
        labels.topic
    ].map(normalizeTaxonomyLabel).join('>');
}

function taxonomyId(type, label, parentId = '') {
    const prefix = { class: 'class', subject: 'subject', chapter: 'chapter', topic: 'topic' }[type] || type;
    return `${parentId ? `${parentId}__` : ''}${prefix}_${slugify(label)}`;
}

function normalizeTaxonomyLabel(value) {
    return String(value || '').trim().replace(/\s+/g, ' ');
}

function slugify(value) {
    const slug = normalizeTaxonomyLabel(value)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug || 'untitled';
}

function sortTaxonomyNodes(a, b) {
    return (a.label || '').localeCompare(b.label || '', undefined, { numeric: true, sensitivity: 'base' });
}

function questionCard(q) {
    const reaction = reactions.get(q.id) || { likes: 0, dislikes: 0, mine: null };
    const mine = currentUser && q.authorUid === currentUser.uid;
    const isArchived = q.status === 'archived';
    const availableLists = activeLists();
    const listButtons = currentUser && availableLists.length
        ? `<select data-add-to-list="${q.id}">
                <option value="">Add to list</option>
                ${availableLists.map(list => `<option value="${list.id}">${esc(list.name)}</option>`).join('')}
           </select>`
        : '';
    const ownerActions = mine
        ? `<button class="pill-btn" data-edit="${q.id}">Edit</button>
           <button class="pill-btn ${isArchived ? '' : 'danger'}" data-${isArchived ? 'unarchive' : 'archive'}="${q.id}">${isArchived ? 'Unarchive' : 'Archive'}</button>`
        : '';
    return `
        <article class="question-card">
            <div class="question-card-head">
                ${mine && !isArchived && appliedFilters?.visibilityFilter === 'mine' ? `<label><input type="checkbox" data-archive-select="${esc(q.id)}" ${selectedArchiveIds.has(q.id) ? 'checked' : ''}> Select</label>` : ''}
                <span class="type-chip">${TYPE_LABELS[q.type] || q.type}</span>
                <span class="status-chip ${q.status || 'published'}">${esc(q.status || 'published')}</span>
            </div>
            <div class="rich-content">${sanitizeRich(displayPrompt(q))}</div>
            <div class="question-meta">
                <span>${esc(taxonomyLabel(q, 'class') || 'Class')}</span>
                <span>${esc(taxonomyLabel(q, 'subject') || 'Subject')}</span>
                <span>${esc(taxonomyLabel(q, 'chapter') || 'Chapter')}</span>
                <span>${esc(taxonomyLabel(q, 'topic') || 'Topic')}</span>
                <span>${esc(q.difficulty || 'Medium')}</span>
            </div>
            <div class="card-answer"><strong>Answer:</strong> ${answerHtml(q)}</div>
            ${translationSummary(q)}
            <div class="card-footer">
                <div class="reaction-row">
                    <button class="pill-btn" data-react="like" data-id="${q.id}" ${!currentUser ? 'disabled' : ''}>Like ${reaction.likes}</button>
                    <button class="pill-btn" data-react="dislike" data-id="${q.id}" ${!currentUser ? 'disabled' : ''}>Dislike ${reaction.dislikes}</button>
                    ${isArchived ? '' : listButtons}
                </div>
                <span class="spacer"></span>
                ${ownerActions}
            </div>
        </article>
    `;
}

function answerHtml(q) {
    if (q.type === 'mcq') {
        return (q.options || []).map((opt, i) => `${LABELS[i]}. ${sanitizeRich(opt.html || '')}${opt.correct ? ' (correct)' : ''}`).join('<br>');
    }
    if (q.type === 'true_false') return q.trueAnswer ? 'True' : 'False';
    if (q.type === 'fib') {
        return (q.fibBanks || []).map(bank => `${esc(bank.label || 'Blank')}: ${esc((bank.answers || []).join(' / '))}`).join('<br>');
    }
    return sanitizeRich(q.shortAnswerHtml || '');
}

function answerText(q) {
    if (q.type === 'mcq') return (q.options || []).map((opt, i) => `${LABELS[i]} ${stripHtml(opt.html)} ${opt.correct ? 'correct' : ''}`).join(' ');
    if (q.type === 'fib') return (q.fibBanks || []).map(b => `${b.label} ${(b.answers || []).join(' ')}`).join(' ');
    if (q.type === 'true_false') return q.trueAnswer ? 'True' : 'False';
    return stripHtml(q.shortAnswerHtml);
}

function translationSummary(q) {
    const langs = Object.keys(q.translations || {});
    if (!langs.length) return '';
    return `<div class="question-meta">${langs.map(lang => `<span>${esc(lang)}</span>`).join('')}</div>`;
}

function bindQuestionCardActions() {
    document.querySelectorAll('[data-edit]').forEach(btn => btn.addEventListener('click', () => {
        openQuestionDialog(questions.find(q => q.id === btn.dataset.edit));
    }));
    document.querySelectorAll('[data-archive]').forEach(btn => btn.addEventListener('click', () => archiveQuestion(btn.dataset.archive)));
    document.querySelectorAll('[data-unarchive]').forEach(btn => btn.addEventListener('click', () => unarchiveQuestion(btn.dataset.unarchive)));
    document.querySelectorAll('[data-react]').forEach(btn => btn.addEventListener('click', () => setReaction(btn.dataset.id, btn.dataset.react)));
    document.querySelectorAll('[data-add-to-list]').forEach(select => select.addEventListener('change', () => {
        if (select.value) addQuestionToList(select.value, select.dataset.addToList);
        select.value = '';
    }));
}

let comprehensionQuestions = [];
let comprehensionIndex = 0;

function collectQuestionContent() {
    const type = $('qType').value;
    const payload = {
        type, difficulty: $('qDifficulty').value,
        promptHtml: sanitizeRich($('qPrompt').innerHTML),
        explanation: $('qExplanation').value.trim(),
        translations: collectTranslations(),
        options: [], trueAnswer: true, fibBanks: [], shortAnswerHtml: ''
    };
    collectQuestionAnswer(payload);
    return payload;
}

function showComprehensionQuestion(index) {
    comprehensionIndex = index;
    const question = comprehensionQuestions[index];
    $('qType').value = question.type || 'mcq';
    $('qDifficulty').value = question.difficulty || 'Medium';
    $('qPrompt').innerHTML = sanitizeRich(question.promptHtml || '');
    $('qExplanation').value = question.explanation || '';
    renderAnswerEditor(question);
    renderTranslations(question.translations || {});
    $('comprehensionQuestion').innerHTML = comprehensionQuestions.map((_, i) => `<option value="${i}">Question ${i + 1}</option>`).join('');
    $('comprehensionQuestion').value = String(index);
    $('removeComprehensionQuestion').disabled = comprehensionQuestions.length <= 2;
    activeEditor = null;
    savedSelectionRange = null;
    activeTarget = null;
}

function setComprehensionMode() {
    const enabled = $('qFormat').value === 'comprehension';
    $('comprehensionEditor').hidden = !enabled;
    if (enabled) {
        if (!comprehensionQuestions.length) comprehensionQuestions = [collectQuestionContent(), {}];
        else comprehensionQuestions[comprehensionIndex] = collectQuestionContent();
        showComprehensionQuestion(comprehensionIndex);
    }
    $('saveQuestionBtn').textContent = enabled ? 'Save Comprehension' : 'Save Question';
}

function openQuestionDialog(question = null) {
    if (!currentUser) {
        toast('Sign in with Google to create questions');
        return;
    }
    questionAuthoring.reset();
    activeQuestionId = question?.id || null;
    comprehensionQuestions = [];
    comprehensionIndex = 0;
    $('qFormat').value = 'single';
    $('comprehensionModeField').hidden = !!question;
    $('comprehensionEditor').hidden = true;
    const sharedPassage = question && referencesPassage(question)
        ? comprehensionPassages.get(question.comprehensionId) : null;
    $('qPassage').innerHTML = sanitizeRich(sharedPassage?.passageHtml || '');
    $('comprehensionEditor').hidden = !sharedPassage;
    $('comprehensionNavigation').hidden = !!question;
    $('comprehensionHelp').textContent = sharedPassage
        ? 'Editing this passage updates every question that references it. Save to apply your changes.'
        : 'Class, subject, chapter, topic, and status apply to all questions.';
    $('saveQuestionBtn').textContent = 'Save Question';
    $('questionSaveStatus').textContent = '';
    renderQuestionListOptions();
    els.questionDialogTitle.textContent = activeQuestionId ? 'Edit Question' : 'New Question';
    $('archiveQuestionBtn').hidden = !activeQuestionId;
    $('archiveQuestionBtn').textContent = question?.status === 'archived' ? 'Unarchive' : 'Archive';
    $('archiveQuestionBtn').classList.toggle('danger', question?.status !== 'archived');
    renderQuestionTaxonomyOptions(question ? questionTaxonomySelection(question) : {});
    $('newQuestionChapter').value = '';
    $('newQuestionTopic').value = '';
    $('qDifficulty').value = question?.difficulty || 'Medium';
    $('qType').value = question?.type || 'short_answer';
    $('qStatus').value = question?.status === 'archived' ? question.previousStatus || 'published' : question?.status || 'published';
    $('qPrompt').innerHTML = sanitizeRich(question?.promptHtml || '');
    $('qExplanation').value = question?.explanation || '';
    renderAnswerEditor(question);
    renderTranslations(question?.translations || {});
    activeEditor = null;
    savedSelectionRange = null;
    activeTarget = null;
    els.questionDialog.showModal();
}

function closeQuestionDialog() {
    questionAuthoring.reset();
    activeQuestionId = null;
    activeEditor = null;
    savedSelectionRange = null;
    activeTarget = null;
    els.questionDialog.close();
}

function questionTaxonomySelection(question) {
    if (!question) return {};
    const path = normalizeQuestionTaxonomy(question);
    if (!path) return {};
    return {
        classId: path.classId,
        subjectId: path.subjectId,
        chapterId: path.chapterId,
        topicId: path.topicId
    };
}

function renderAnswerEditor(question = null) {
    const type = $('qType').value;
    if (type === 'mcq') {
        const options = question?.options || LABELS.map(() => ({ html: '', correct: false }));
        els.answerEditor.innerHTML = `
            <div class="section-head"><h3>Options</h3><span class="question-meta"><span>Multiple correct supported</span></span></div>
            ${LABELS.map((label, index) => `
                <div class="option-row">
                    <label><input type="checkbox" class="option-correct" data-option="${index}" ${options[index]?.correct ? 'checked' : ''}> ${label}</label>
                    <div class="rich-toolbar" data-toolbar-for="option${index}">
                        <button type="button" data-command="bold"><b>B</b></button>
                        <button type="button" data-command="italic"><i>I</i></button>
                        <button type="button" data-command="code">Code</button>
                        <button type="button" data-insert="equation">Equation</button>
                        <button type="button" data-insert="image">Image</button>
                        <button type="button" data-insert="table">Table</button>
                        <button type="button" data-insert="diagram">Diagram</button>
                    </div>
                    <div id="option${index}" class="rich-editor" contenteditable="true">${sanitizeRich(options[index]?.html || '')}</div>
                </div>`).join('')}
        `;
        return;
    }
    if (type === 'true_false') {
        els.answerEditor.innerHTML = `
            <div class="tf-editor">
                <h3>Answer</h3>
                <label><input type="radio" name="tfAnswer" value="true" ${question?.trueAnswer !== false ? 'checked' : ''}> True</label>
                <label><input type="radio" name="tfAnswer" value="false" ${question?.trueAnswer === false ? 'checked' : ''}> False</label>
            </div>
        `;
        return;
    }
    if (type === 'fib') {
        const banks = question?.fibBanks?.length ? question.fibBanks : [{ label: 'Blank 1', answers: [''] }];
        els.answerEditor.innerHTML = `
            <div class="section-head"><h3>Blank Answer Banks</h3><button class="btn" type="button" id="addFibBankBtn">Add Bank</button></div>
            <div id="fibBankList" class="fib-bank-list">${banks.map(fibBankRow).join('')}</div>
        `;
        $('addFibBankBtn').addEventListener('click', () => {
            $('fibBankList').insertAdjacentHTML('beforeend', fibBankRow({ label: `Blank ${document.querySelectorAll('.blank-bank').length + 1}`, answers: [''] }));
        });
        return;
    }
    els.answerEditor.innerHTML = `
        <div class="section-head">
            <h3>Short Answer</h3>
            <div class="rich-toolbar" data-toolbar-for="shortAnswer">
                <button type="button" data-command="bold"><b>B</b></button>
                <button type="button" data-command="italic"><i>I</i></button>
                <button type="button" data-command="code">Code</button>
                <button type="button" data-insert="equation">Equation</button>
                <button type="button" data-insert="image">Image</button>
                <button type="button" data-insert="table">Table</button>
                <button type="button" data-insert="diagram">Diagram</button>
            </div>
        </div>
        <div id="shortAnswer" class="rich-editor" contenteditable="true">${sanitizeRich(question?.shortAnswerHtml || '')}</div>
    `;
}

function fibBankRow(bank) {
    return `
        <div class="blank-bank">
            <input class="fib-label" value="${esc(bank.label || '')}" placeholder="Blank label">
            <input class="fib-answers" value="${esc((bank.answers || []).join(' | '))}" placeholder="Accepted answers separated by |">
            <button class="pill-btn danger" type="button" onclick="this.closest('.blank-bank').remove()">Remove</button>
        </div>
    `;
}

function renderTranslations(translations) {
    els.translationsContainer.innerHTML = Object.entries(translations).map(([lang, value]) => translationBlock(lang, value)).join('');
}

function addTranslationBlock() {
    const lang = $('translationLang').value.trim();
    if (!lang) return toast('Add a language code');
    if (document.querySelector(`[data-translation="${cssEscape(lang)}"]`)) return toast('Language already exists');
    els.translationsContainer.insertAdjacentHTML('beforeend', translationBlock(lang, {}));
    $('translationLang').value = '';
}

function translationBlock(lang, value) {
    const type = $('qType').value;
    const optionInputs = type === 'mcq'
        ? LABELS.map((label, i) => `<label class="field"><span>Option ${label}</span><input class="translation-option" data-index="${i}" value="${esc(value.options?.[i] || '')}"></label>`).join('')
        : '';
    return `
        <div class="translation-card" data-translation="${esc(lang)}">
            <div class="translation-head">
                <strong>${esc(lang)}</strong>
                <span class="spacer"></span>
                <button class="pill-btn danger" type="button" onclick="this.closest('.translation-card').remove()">Remove</button>
            </div>
            <label class="field"><span>Question</span><textarea class="translation-question" rows="2">${esc(value.question || '')}</textarea></label>
            <label class="field"><span>Answer</span><textarea class="translation-answer" rows="2">${esc(value.answer || '')}</textarea></label>
            <label class="field"><span>Explanation (optional, teacher-facing)</span><textarea class="translation-explanation" rows="3">${esc(value.explanation || '')}</textarea></label>
            ${optionInputs}
        </div>
    `;
}

async function saveQuestion(event) {
    event.preventDefault();
    if ($('saveQuestionBtn').disabled) return;
    const saveStatus = $('questionSaveStatus');
    saveStatus.textContent = '';
    if (!currentUser) {
        saveStatus.textContent = 'Sign in to save this question.';
        return;
    }
    const type = $('qType').value;
    const existing = activeQuestionId ? questions.find(q => q.id === activeQuestionId) : null;
    if (existing && existing.authorUid !== currentUser.uid) return toast('Only the author can edit this question');
    const taxonomyLabels = {
        className: selectedPromptLabel('qClass'),
        subject: selectedPromptLabel('qSubject'),
        chapter: selectedPromptLabel('qChapter'),
        topic: selectedPromptLabel('qTopic')
    };
    const payload = {
        type,
        difficulty: $('qDifficulty').value,
        status: $('qStatus').value,
        promptHtml: sanitizeRich($('qPrompt').innerHTML),
        explanation: $('qExplanation').value.trim(),
        options: [],
        trueAnswer: true,
        fibBanks: [],
        shortAnswerHtml: '',
        translations: collectTranslations(),
        authorUid: currentUser.uid,
        authorName: currentUser.displayName || currentUser.email || 'Teacher',
        updatedAt: serverTimestamp()
    };
    const answerError = collectQuestionAnswer(payload);
    const isComprehension = $('qFormat').value === 'comprehension';
    if (!isComprehension && answerError) return toast(answerError);
    let children = [];
    if (isComprehension) {
        comprehensionQuestions[comprehensionIndex] = collectQuestionContent();
        const passage = sanitizeRich($('qPassage').innerHTML);
        if (!stripHtml(passage)) return toast('Add a shared description or passage');
        children = comprehensionQuestions;
        for (let i = 0; i < children.length; i++) {
            const error = validateComprehensionQuestion(children[i]);
            if (error) {
                showComprehensionQuestion(i);
                return toast(`Question ${i + 1}: ${error}`);
            }
        }
    }
    if (!taxonomyLabels.className || !taxonomyLabels.subject || !taxonomyLabels.chapter || !taxonomyLabels.topic || !stripHtml(payload.promptHtml)) {
        return toast('Class, subject, chapter, topic, and question are required');
    }
    Object.assign(payload, {
        classId: $('qClass').value,
        subjectId: $('qSubject').value,
        chapterId: $('qChapter').value,
        topicId: $('qTopic').value
    });
    if (existing && referencesPassage(existing) && !stripHtml($('qPassage').innerHTML)) {
        return toast('Add a shared description or passage');
    }
    if (!existing) payload.verified = false;
    const listSelection = $('questionListSelect').value;
    const newListName = $('questionNewListName').value.trim();
    if (listSelection === '__new__' && !newListName) return toast('Enter a new list name');
    if (!listSelection && !window.confirm('Save without adding to a list? The question(s) will be saved in the question bank only.')) return;
    if (listSelection && listSelection !== '__new__' && !lists.some(list => list.id === listSelection && list.ownerUid === currentUser.uid && list.status !== 'archived')) return toast('Choose one of your active lists');
    const saveButton = $('saveQuestionBtn');
    saveButton.disabled = true;
    saveButton.textContent = 'Saving…';
    try {
        const batch = writeBatch(db);
        const savedQuestionIds = [];
        if (isComprehension) {
            const passageRef = doc(collection(db, PASSAGES_COLLECTION));
            const groupId = passageRef.id;
            const passageHtml = sanitizeRich($('qPassage').innerHTML);
            batch.set(passageRef, {
                passageHtml, authorUid: currentUser.uid,
                published: payload.status === 'published',
                createdAt: serverTimestamp(), updatedAt: serverTimestamp()
            });
            children.forEach((child, index) => {
                const questionRef = doc(collection(db, COLLECTIONS.questions));
                savedQuestionIds.push(questionRef.id);
                batch.set(questionRef, {
                    ...payload, ...child,
                    comprehensionId: groupId,
                    comprehensionIndex: index,
                    promptHtml: child.promptHtml,
                    createdAt: serverTimestamp()
                });
            });

        } else if (activeQuestionId) {
            savedQuestionIds.push(activeQuestionId);
            if (referencesPassage(existing)) {
                batch.update(doc(db, PASSAGES_COLLECTION, existing.comprehensionId), {
                    passageHtml: sanitizeRich($('qPassage').innerHTML),
                    ...(payload.status === 'published' ? { published: true } : {}),
                    updatedAt: serverTimestamp()
                });
            }
            batch.update(doc(db, COLLECTIONS.questions, activeQuestionId), {
                ...payload,
                className: deleteField(),
                subject: deleteField(),
                chapter: deleteField(),
                topic: deleteField()
            });

        } else {
            payload.createdAt = serverTimestamp();
            const questionRef = doc(collection(db, COLLECTIONS.questions));
            savedQuestionIds.push(questionRef.id);
            batch.set(questionRef, payload);
        }
        let createdList = null;
        if (listSelection === '__new__') {
            const listRef = doc(collection(db, COLLECTIONS.lists));
            createdList = { id: listRef.id, name: newListName, ownerUid: currentUser.uid, status: 'active', questionIds: savedQuestionIds };
            const { id, ...listData } = createdList;
            batch.set(listRef, { ...listData, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        } else if (listSelection) {
            batch.update(doc(db, COLLECTIONS.lists, listSelection), { questionIds: arrayUnion(...savedQuestionIds), updatedAt: serverTimestamp() });
        }
        await batch.commit();
        if (createdList) {
            if (!lists.some(list => list.id === createdList.id)) lists.unshift(createdList);
            $('questionNewListName').value = '';
            renderQuestionListOptions(createdList.id);
        }
        toast(isComprehension ? `Comprehension created with ${children.length} questions` : existing ? 'Question updated' : 'Question created');
        closeQuestionDialog();
        loadQuestionPage(questionPage);
    } catch (error) {
        console.error('Question save failed', error);
        saveStatus.textContent = error.code === 'permission-denied' || error.code === 'firestore/permission-denied'
            ? 'Question was not saved: Firestore denied permission to save the question, passage, or selected list. Check your account permissions and deployed rules. Your entered content is still here.'
            : `Question was not saved (${error.code || 'unknown error'}): ${error.message || 'Please try again.'} Your entered content is still here.`;
    } finally {
        saveButton.disabled = false;
        saveButton.textContent = isComprehension ? 'Save Comprehension' : 'Save Question';
    }
}

function collectQuestionAnswer(payload) {
    const type = payload.type;
    if (type === 'mcq') {
        payload.options = LABELS.map((_, i) => ({
            html: sanitizeRich($(`option${i}`).innerHTML),
            correct: document.querySelector(`.option-correct[data-option="${i}"]`)?.checked || false
        }));
        if (!payload.options.some(option => option.correct)) return 'Select at least one correct option';
    } else if (type === 'true_false') {
        payload.trueAnswer = document.querySelector('input[name="tfAnswer"]:checked')?.value !== 'false';
    } else if (type === 'fib') {
        payload.fibBanks = Array.from(document.querySelectorAll('.blank-bank')).map(row => ({
            label: row.querySelector('.fib-label').value.trim() || 'Blank',
            answers: row.querySelector('.fib-answers').value.split('|').map(v => v.trim()).filter(Boolean)
        })).filter(bank => bank.answers.length);
        if (!payload.fibBanks.length) return 'Add at least one answer bank';
    } else {
        payload.shortAnswerHtml = sanitizeRich($('shortAnswer').innerHTML);
    }
}

function validateComprehensionQuestion(question) {
    if (!stripHtml(question.promptHtml || '')) return 'Add question text';
    if (question.type === 'mcq') {
        if (!(question.options || []).some(option => option.correct)) return 'Select at least one correct option';
        if (question.options.some(option => !stripHtml(option.html))) return 'Fill in all four options';
    }
    if (question.type === 'fib' && !question.fibBanks.length) return 'Add at least one answer bank';
    if (question.type === 'short_answer' && !stripHtml(question.shortAnswerHtml)) return 'Add an answer';
    return '';
}

function collectTranslations() {
    const out = {};
    document.querySelectorAll('.translation-card').forEach(card => {
        const lang = card.dataset.translation;
        out[lang] = {
            question: card.querySelector('.translation-question').value.trim(),
            answer: card.querySelector('.translation-answer').value.trim(),
            explanation: card.querySelector('.translation-explanation').value.trim(),
            options: Array.from(card.querySelectorAll('.translation-option')).map(input => input.value.trim())
        };
    });
    return out;
}

async function archiveActiveQuestion() {
    const question = questions.find(q => q.id === activeQuestionId);
    let changed = false;
    if (question?.status === 'archived') {
        changed = await unarchiveQuestion(activeQuestionId);
    } else if (activeQuestionId) {
        changed = await archiveQuestion(activeQuestionId);
    }
    if (changed) closeQuestionDialog();
}

function bulkArchiveCandidates() {
    if (!currentUser || appliedFilters?.visibilityFilter !== 'mine') return [];
    return getFilteredQuestions().filter(q => q.authorUid === currentUser.uid && q.status !== 'archived');
}

function renderBulkArchiveSelection() {
    const candidates = bulkArchiveCandidates();
    const eligible = new Set(candidates.map(q => q.id));
    selectedArchiveIds = new Set([...selectedArchiveIds].filter(id => eligible.has(id)));
    $('bulkArchiveToolbar').hidden = !currentUser || appliedFilters?.visibilityFilter !== 'mine';
    const selectAll = $('selectAllFilteredQuestions');
    selectAll.checked = candidates.length > 0 && selectedArchiveIds.size === candidates.length;
    selectAll.indeterminate = selectedArchiveIds.size > 0 && !selectAll.checked;
    selectAll.disabled = !candidates.length;
    $('bulkArchiveCount').textContent = `${selectedArchiveIds.size} selected`;
    $('previewBulkArchiveBtn').disabled = !selectedArchiveIds.size;
}

function previewBulkArchive() {
    bulkArchivePreviewRows = bulkArchiveCandidates().filter(q => selectedArchiveIds.has(q.id))
        .map(q => ({ ...q }));
    if (!bulkArchivePreviewRows.length) return;
    $('bulkArchiveStatus').textContent = '';
    $('bulkArchivePreview').innerHTML = `<p>${bulkArchivePreviewRows.length} questions will be archived.</p>
        <div class="import-table-scroll"><table class="import-table"><thead><tr><th>Question</th><th>Class / Subject / Chapter / Topic</th><th>Current status</th></tr></thead>
        <tbody>${bulkArchivePreviewRows.map(q => `<tr><td>${esc(stripHtml(displayPrompt(q)))}</td><td>${esc(['class', 'subject', 'chapter', 'topic'].map(type => taxonomyLabel(q, type)).join(' / '))}</td><td>${esc(q.status || 'published')}</td></tr>`).join('')}</tbody></table></div>`;
    $('bulkArchiveDialog').showModal();
}

async function confirmBulkArchive() {
    if (bulkArchiveSaving || !bulkArchivePreviewRows.length) return;
    const valid = currentUser && bulkArchivePreviewRows.every(preview => {
        const live = questions.find(q => q.id === preview.id);
        return live && live.authorUid === currentUser.uid && preview.authorUid === currentUser.uid
            && live.status !== 'archived' && live.status === preview.status;
    });
    if (!valid) {
        $('bulkArchiveStatus').textContent = 'Questions or account changed. Cancel and preview again. No changes were made.';
        return;
    }
    bulkArchiveSaving = true;
    $('confirmBulkArchiveBtn').disabled = true;
    $('cancelBulkArchiveBtn').disabled = true;
    let archived = 0;
    try {
        for (const group of chunk(bulkArchivePreviewRows, 400)) {
            const batch = writeBatch(db);
            group.forEach(q => batch.update(doc(db, COLLECTIONS.questions, q.id), {
                status: 'archived', previousStatus: q.status || 'published',
                updatedAt: serverTimestamp(), archivedAt: serverTimestamp()
            }));
            await batch.commit();
            archived += group.length;
            group.forEach(q => selectedArchiveIds.delete(q.id));
            $('bulkArchiveStatus').textContent = `${archived} questions archived.`;
        }
        bulkArchivePreviewRows = [];
        $('bulkArchiveDialog').close();
        toast(`${archived} questions archived`);
        loadQuestionPage(0);
    } catch (error) {
        bulkArchivePreviewRows = [];
        $('bulkArchiveStatus').textContent = `${archived} questions archived. Remaining questions could not be archived (${error.code || 'unknown error'}). Cancel and preview again before retrying.`;
    } finally {
        bulkArchiveSaving = false;
        $('confirmBulkArchiveBtn').disabled = false;
        $('cancelBulkArchiveBtn').disabled = false;
    }
}

async function archiveQuestion(id) {
    const question = questions.find(q => q.id === id);
    if (!currentUser || !question || question.authorUid !== currentUser.uid) {
        toast('Only the author can archive');
        return false;
    }
    if (!window.confirm('Archive this question?')) return false;
    await updateDoc(doc(db, COLLECTIONS.questions, id), {
        status: 'archived',
        previousStatus: question.status === 'archived' ? question.previousStatus || 'published' : question.status || 'published',
        updatedAt: serverTimestamp(),
        archivedAt: serverTimestamp()
    });
    toast('Question archived');
    loadQuestionPage(questionPage);
    return true;
}

async function unarchiveQuestion(id) {
    const question = questions.find(q => q.id === id);
    if (!currentUser || !question || question.authorUid !== currentUser.uid) {
        toast('Only the author can unarchive');
        return false;
    }
    if (!window.confirm('Unarchive this question?')) return false;
    await updateDoc(doc(db, COLLECTIONS.questions, id), {
        status: question.previousStatus && question.previousStatus !== 'archived' ? question.previousStatus : 'published',
        previousStatus: deleteField(),
        archivedAt: deleteField(),
        updatedAt: serverTimestamp()
    });
    toast('Question unarchived');
    loadQuestionPage(questionPage);
    return true;
}

async function setReaction(questionId, value) {
    if (!currentUser) return toast('Sign in to react');
    const id = `${questionId}_${currentUser.uid}`;
    await setDoc(doc(db, COLLECTIONS.reactions, id), {
        questionId,
        userId: currentUser.uid,
        value,
        updatedAt: serverTimestamp()
    });
    await loadReactions();
    render();
}

async function createList() {
    if (!currentUser) return toast('Sign in to create lists');
    const name = $('newListName').value.trim();
    if (!name) return toast('Enter a list name');
    await addDoc(collection(db, COLLECTIONS.lists), {
        name,
        ownerUid: currentUser.uid,
        status: 'active',
        questionIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });
    $('newListName').value = '';
    toast('List created');
}

async function addQuestionToList(listId, questionId) {
    const list = lists.find(l => l.id === listId);
    if (!list) return;
    const ids = Array.from(new Set([...(list.questionIds || []), questionId]));
    await updateDoc(doc(db, COLLECTIONS.lists, listId), { questionIds: ids, updatedAt: serverTimestamp() });
    toast('Added to list');
}

async function removeQuestionFromList(listId, questionId) {
    const list = lists.find(l => l.id === listId);
    if (!list) return;
    await updateDoc(doc(db, COLLECTIONS.lists, listId), {
        questionIds: (list.questionIds || []).filter(id => id !== questionId),
        updatedAt: serverTimestamp()
    });
}

async function archiveList(listId) {
    const list = lists.find(l => l.id === listId);
    if (!currentUser || !list || list.ownerUid !== currentUser.uid) return toast('Only the owner can archive this list');
    if (!window.confirm('Archive this list?')) return;
    await updateDoc(doc(db, COLLECTIONS.lists, listId), {
        status: 'archived',
        previousStatus: list.status === 'archived' ? list.previousStatus || 'active' : list.status || 'active',
        archivedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });
    toast('List archived');
}

async function unarchiveList(listId) {
    const list = lists.find(l => l.id === listId);
    if (!currentUser || !list || list.ownerUid !== currentUser.uid) return toast('Only the owner can unarchive this list');
    if (!window.confirm('Unarchive this list?')) return;
    await updateDoc(doc(db, COLLECTIONS.lists, listId), {
        status: list.previousStatus && list.previousStatus !== 'archived' ? list.previousStatus : 'active',
        previousStatus: deleteField(),
        archivedAt: deleteField(),
        updatedAt: serverTimestamp()
    });
    toast('List unarchived');
}

function renderLists() {
    if (!currentUser) {
        els.listsContainer.innerHTML = `<div class="empty-card">Sign in to manage lists.</div>`;
        return;
    }
    const visibleLists = getVisibleLists();
    els.listsContainer.innerHTML = visibleLists.length ? visibleLists.map(list => {
        const items = (list.questionIds || []).map(id => questions.find(q => q.id === id)).filter(Boolean);
        const isArchived = list.status === 'archived';
        return `
            <article class="list-card">
                <p>${(list.questionIds || []).length} questions in this list. Preview below includes questions on the current bank page; use View for the complete list.</p>
                <div class="list-head">
                    <h3>${esc(list.name)}${isArchived ? ' <span class="status-chip archived">archived</span>' : ''}</h3>
                    <div class="list-card-actions">
                        <a class="pill-btn" href="list-detail.html?id=${encodeURIComponent(list.id)}">View</a>
                        <a class="pill-btn" href="question-paper.html?id=${encodeURIComponent(list.id)}">Edit MCQ paper</a>
                        <button class="pill-btn ${isArchived ? '' : 'danger'}" data-${isArchived ? 'unarchive-list' : 'archive-list'}="${list.id}">${isArchived ? 'Unarchive' : 'Archive'}</button>
                    </div>
                </div>
                <div class="list-items">
                    ${items.length ? items.map(q => `
                        <div class="mini-question">
                            <span>${esc(stripHtml(displayPrompt(q)).slice(0, 120))}</span>
                            ${isArchived ? '' : `<button class="pill-btn danger" data-remove-from-list="${list.id}" data-question="${q.id}">Remove</button>`}
                        </div>
                    `).join('') : ((list.questionIds || []).length ? '<div class="empty-card">No list questions on the current bank page. Open View to see this list.</div>' : '<div class="empty-card">No questions in this list.</div>')}
                </div>
            </article>
        `;
    }).join('') : `<div class="empty-card">No lists yet.</div>`;
    document.querySelectorAll('[data-archive-list]').forEach(btn => btn.addEventListener('click', () => archiveList(btn.dataset.archiveList)));
    document.querySelectorAll('[data-unarchive-list]').forEach(btn => btn.addEventListener('click', () => unarchiveList(btn.dataset.unarchiveList)));
    document.querySelectorAll('[data-remove-from-list]').forEach(btn => btn.addEventListener('click', () => removeQuestionFromList(btn.dataset.removeFromList, btn.dataset.question)));
}

function getVisibleLists() {
    const status = els.listStatusFilter.value;
    return lists.filter(list => {
        const isArchived = list.status === 'archived';
        if (status === 'archived') return isArchived;
        if (status === 'all') return true;
        return !isArchived;
    });
}

function activeLists() {
    return lists.filter(list => list.status !== 'archived');
}

function switchView(view) {
    document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('active', tab.dataset.view === view));
    $('bankView').hidden = view !== 'bank';
    $('listsView').hidden = view !== 'lists';
}

function applyEditorCommand(command) {
    const editor = (activeTarget && activeTarget.type === 'rich' && activeTarget.element?.isConnected)
        ? activeTarget.element
        : (getEditorForRange(savedSelectionRange) || activeEditor);
    if (!editor || !editor.classList?.contains('rich-editor')) return;
    editor.focus();
    if (command === 'code') {
        document.execCommand('formatBlock', false, 'pre');
    } else {
        document.execCommand(command, false, null);
    }
}

function openTool(kind, initialVal) {
    if (!activeTarget || !activeTarget.element?.isConnected) {
        ensureSavedSelection();
    }
    if (!activeTarget || !activeTarget.element?.isConnected) {
        return toast('Place the cursor in an editor or field first');
    }
    els.toolDialog.dataset.tool = kind;
    els.toolDialogTitle.textContent = `Insert ${kind[0].toUpperCase()}${kind.slice(1)}`;
    if (kind === 'equation') {
        const currentLatex = initialVal !== undefined ? initialVal : (FORMULA_LIBRARY[0]?.latex || '\\frac{a}{b}');
        els.toolDialogBody.innerHTML = `
            <label class="field"><span>LaTeX Expression</span><input id="latexInput" value="${esc(currentLatex)}"></label>
            <div class="form-grid">
                <label class="field"><span>Save Name</span><input id="customFormulaName" placeholder="Custom formula name"></label>
                <label class="field"><span>Category</span><input id="customFormulaCategory" value="Custom"></label>
                <label class="field"><span>Action</span><button class="btn" id="saveCustomFormulaBtn" type="button">Save Custom Equation</button></label>
            </div>
            <label class="field" style="margin-top: 6px;"><span>Formula Library (Click to select, double-click to insert)</span></label>
            <div class="formula-grid">${formulaCardsHtml(currentLatex)}</div>
            <label class="field" style="margin-top: 6px;"><span>Preview</span></label>
            <div id="formulaPreview" class="diagram-preview"></div>
        `;

        const latexInput = $('latexInput');
        const cards = els.toolDialogBody.querySelectorAll('.formula-card[data-latex]');

        function updateSelectionHighlight(val) {
            cards.forEach(card => {
                if (card.dataset.latex === val) {
                    card.classList.add('selected');
                } else {
                    card.classList.remove('selected');
                }
            });
        }

        latexInput.addEventListener('input', () => {
            updateSelectionHighlight(latexInput.value.trim());
            renderFormulaPreview();
        });

        latexInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                confirmToolInsert();
            }
        });

        $('saveCustomFormulaBtn').addEventListener('click', saveCustomFormulaFromModal);

        cards.forEach(btn => {
            btn.addEventListener('click', (event) => {
                if (event.target.closest('[data-favorite]')) return;
                cards.forEach(c => c.classList.remove('selected'));
                btn.classList.add('selected');
                latexInput.value = btn.dataset.latex;
                const nameInput = $('customFormulaName');
                if (nameInput && !nameInput.value.trim()) {
                    nameInput.value = btn.querySelector('strong')?.textContent || '';
                }
                saveRecentFormula(btn.dataset.latex);
                renderFormulaPreview();
            });

            btn.addEventListener('dblclick', (event) => {
                if (event.target.closest('[data-favorite]')) return;
                cards.forEach(c => c.classList.remove('selected'));
                btn.classList.add('selected');
                latexInput.value = btn.dataset.latex;
                saveRecentFormula(btn.dataset.latex);
                confirmToolInsert();
            });
        });

        els.toolDialogBody.querySelectorAll('[data-favorite]').forEach(btn => {
            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                const latex = btn.dataset.favorite;
                toggleFavoriteFormula(latex);
                const currentVal = $('latexInput')?.value || latex;
                openTool('equation', currentVal);
            });
        });

        renderFormulaPreview();
    } else if (kind === 'diagram') {
        els.toolDialogBody.innerHTML = `
            <label class="field"><span>Mermaid</span><textarea id="diagramInput" rows="8">flowchart TD
    A[Question] --> B{Answer}
    B --> C[Correct]
    B --> D[Review]</textarea></label>
            <div id="diagramPreview" class="diagram-preview"></div>
        `;
        $('diagramInput').addEventListener('input', renderDiagramPreview);
        renderDiagramPreview();
    } else if (kind === 'table') {
        els.toolDialogBody.innerHTML = `
            <div class="form-grid">
                <label class="field"><span>Rows</span><input id="tableRows" type="number" min="1" max="12" value="2"></label>
                <label class="field"><span>Columns</span><input id="tableCols" type="number" min="1" max="8" value="2"></label>
            </div>
        `;
    } else if (kind === 'image') {
        $('hiddenImageInput').value = '';
        $('hiddenImageInput').click();
        return;
    }
    if (!els.toolDialog.open) els.toolDialog.showModal();
}

let isConfirmingTool = false;

function confirmToolInsert() {
    if (isConfirmingTool) return;
    isConfirmingTool = true;
    try {
        const kind = els.toolDialog.dataset.tool;
        let htmlToInsert = null;
        let textToInsert = null;
        let latexToSave = null;

        if (kind === 'equation') {
            const latex = $('latexInput')?.value.trim();
            if (!latex) return toast('Please select or enter a formula');
            htmlToInsert = renderMathToken(latex);
            textToInsert = latex;
            latexToSave = latex;
        } else if (kind === 'diagram') {
            const code = $('diagramInput')?.value.trim();
            if (!code) return toast('Please enter Mermaid diagram code');
            htmlToInsert = `<div class="mermaid-token" data-code="${esc(code)}"><pre>${esc(code)}</pre></div><p></p>`;
            textToInsert = code;
        } else if (kind === 'table') {
            const rows = Number($('tableRows')?.value || 2);
            const cols = Number($('tableCols')?.value || 2);
            htmlToInsert = createTableHtml(rows, cols);
            textToInsert = `[Table ${rows}x${cols}]`;
        }

        els.toolDialog.close();

        if (htmlToInsert || textToInsert) {
            insertContentAtTarget(htmlToInsert, textToInsert);
        }
        if (latexToSave) {
            saveRecentFormula(latexToSave);
        }
    } finally {
        setTimeout(() => {
            isConfirmingTool = false;
        }, 200);
    }
}

function insertSelectedImage(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        const html = `<img src="${reader.result}" alt="">`;
        const text = reader.result;
        insertContentAtTarget(html, text);
    };
    reader.readAsDataURL(file);
}

function insertContentAtTarget(html, text = '') {
    if (activeTarget && activeTarget.type === 'input' && activeTarget.element?.isConnected) {
        const input = activeTarget.element;
        const val = input.value ?? '';
        const start = Math.min(activeTarget.start ?? val.length, val.length);
        const end = Math.min(activeTarget.end ?? val.length, val.length);
        const insertion = text !== undefined && text !== null ? text : (html ? html.replace(/<[^>]+>/g, '') : '');

        const before = val.slice(0, start);
        const after = val.slice(end);
        input.value = before + insertion + after;

        const nextPos = start + insertion.length;
        input.focus();
        try {
            input.setSelectionRange(nextPos, nextPos);
        } catch {}

        activeTarget.start = nextPos;
        activeTarget.end = nextPos;

        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return;
    }

    const editor = (activeTarget && activeTarget.type === 'rich' && activeTarget.element?.isConnected)
        ? activeTarget.element
        : (getEditorForRange(savedSelectionRange) || activeEditor || $('qPrompt'));

    if (!editor || !editor.isConnected) return;
    activeEditor = editor;
    editor.focus();

    const sel = window.getSelection();
    let range = null;

    if (activeTarget && activeTarget.type === 'rich' && activeTarget.range && editor.contains(activeTarget.range.commonAncestorContainer)) {
        range = activeTarget.range;
    } else if (savedSelectionRange && editor.contains(savedSelectionRange.commonAncestorContainer)) {
        range = savedSelectionRange;
    } else if (sel && sel.rangeCount > 0 && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        range = sel.getRangeAt(0);
    } else {
        range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
    }

    sel.removeAllRanges();
    sel.addRange(range);

    range.deleteContents();

    const template = document.createElement('template');
    template.innerHTML = html || esc(text);
    const frag = template.content;
    const lastNode = frag.lastChild;

    range.insertNode(frag);

    if (lastNode) {
        const newRange = document.createRange();
        newRange.setStartAfter(lastNode);
        newRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(newRange);
        savedSelectionRange = newRange.cloneRange();
        activeTarget = { type: 'rich', element: editor, range: savedSelectionRange };
    } else if (sel && sel.rangeCount > 0) {
        savedSelectionRange = sel.getRangeAt(0).cloneRange();
        activeTarget = { type: 'rich', element: editor, range: savedSelectionRange };
    }

    editor.dispatchEvent(new Event('input', { bubbles: true }));
}

function insertHtml(html, text = '') {
    insertContentAtTarget(html, text);
}

function renderFormulaPreview() {
    const latex = $('latexInput')?.value || '';
    const previewEl = $('formulaPreview');
    if (!previewEl) return;
    if (!latex.trim()) {
        previewEl.innerHTML = '<span style="color: var(--muted); font-size: 13px;">Preview will appear here</span>';
        return;
    }
    try {
        if (window.katex) {
            previewEl.innerHTML = window.katex.renderToString(latex, { throwOnError: false, displayMode: true });
        } else {
            previewEl.innerHTML = `<code>${esc(latex)}</code>`;
        }
    } catch {
        previewEl.innerHTML = `<code>${esc(latex)}</code>`;
    }
}

async function renderDiagramPreview() {
    const target = $('diagramPreview');
    const code = $('diagramInput')?.value || '';
    if (!window.mermaid || !target) return;
    try {
        await window.mermaid.parse(code);
        const { svg } = await window.mermaid.render(`qb_diag_${Date.now()}`, code);
        target.innerHTML = svg;
    } catch {
        target.textContent = 'Unable to render diagram';
    }
}

function showTableTools(cell) {
    hideTableTools();
    const rect = cell.getBoundingClientRect();
    const tools = document.createElement('div');
    tools.className = 'table-tools';
    tools.style.cssText = `position: fixed; left: ${Math.max(8, rect.left)}px; top: ${Math.max(8, rect.top - 42)}px; z-index: 30; display: flex; gap: 4px; background: #fff; border: 1px solid var(--line); border-radius: 7px; padding: 4px; box-shadow: var(--shadow);`;
    tools.innerHTML = `
        <button class="pill-btn" data-table-tool="row">Row</button>
        <button class="pill-btn" data-table-tool="col">Col</button>
        <button class="pill-btn" data-table-tool="merge">Merge</button>
        <button class="pill-btn" data-table-tool="split">Split</button>
        <button class="pill-btn" data-table-tool="fit">Fit</button>
        <button class="pill-btn" data-table-tool="resize">Resize</button>
    `;
    document.body.appendChild(tools);
    tools.querySelectorAll('[data-table-tool]').forEach(btn => btn.addEventListener('click', () => applyTableTool(btn.dataset.tableTool)));
}

function hideTableTools() {
    document.querySelector('.table-tools')?.remove();
}

function applyTableTool(tool) {
    if (!selectedTableCell) return;
    const table = selectedTableCell.closest('table');
    const row = selectedTableCell.closest('tr');
    const cellIndex = Array.from(row.children).indexOf(selectedTableCell);
    if (tool === 'row') {
        const newRow = row.cloneNode(true);
        newRow.querySelectorAll('td, th').forEach(cell => cell.innerHTML = '');
        row.after(newRow);
    }
    if (tool === 'col') {
        Array.from(table.rows).forEach(tableRow => {
            const newCell = document.createElement('td');
            newCell.contentEditable = 'true';
            tableRow.children[cellIndex]?.after(newCell);
        });
    }
    if (tool === 'merge') {
        const next = selectedTableCell.nextElementSibling;
        if (next) {
            selectedTableCell.colSpan = (selectedTableCell.colSpan || 1) + (next.colSpan || 1);
            selectedTableCell.innerHTML += ` ${next.innerHTML}`;
            next.remove();
        }
    }
    if (tool === 'split' && selectedTableCell.colSpan > 1) {
        selectedTableCell.colSpan -= 1;
        const newCell = document.createElement('td');
        newCell.contentEditable = 'true';
        selectedTableCell.after(newCell);
    }
    if (tool === 'fit') {
        table.style.width = '100%';
        table.style.tableLayout = 'fixed';
    }
    if (tool === 'resize') {
        const width = prompt('Table width', table.style.width || '100%');
        if (width) table.style.width = width;
    }
}

function createTableHtml(rows, cols) {
    let html = '<table style="width:100%;table-layout:fixed"><tbody>';
    for (let r = 0; r < rows; r += 1) {
        html += '<tr>';
        for (let c = 0; c < cols; c += 1) html += '<td contenteditable="true"></td>';
        html += '</tr>';
    }
    return `${html}</tbody></table>`;
}

function renderMathToken(latex) {
    try {
        const rendered = window.katex ? window.katex.renderToString(latex, { throwOnError: false }) : esc(latex);
        return `<span class="math-token" data-latex="${esc(latex)}" contenteditable="false">${rendered}</span>\u00A0`;
    } catch {
        return `<code class="math-token" data-latex="${esc(latex)}" contenteditable="false">${esc(latex)}</code>\u00A0`;
    }
}

function formulaCardsHtml(selectedLatex = '') {
    const favorites = getFavoriteFormulas();
    const recentLatex = JSON.parse(localStorage.getItem('qb_recent_formulas_v1') || '[]');
    const recent = recentLatex.map((latex, index) => ({ id: `recent_${index}`, category: 'Recently Used', name: latex, latex }));
    const formulas = [...getCustomFormulas(), ...recent, ...FORMULA_LIBRARY];
    return formulas.map(f => {
        const isSelected = selectedLatex && f.latex === selectedLatex;
        const isFav = favorites.includes(f.latex);
        return `
            <button class="formula-card${isSelected ? ' selected' : ''}" type="button" data-latex="${esc(f.latex)}">
                <div class="formula-card-top">
                    <strong>${esc(f.name)}</strong>
                    <span class="pill-btn${isFav ? ' active' : ''}" data-favorite="${esc(f.latex)}">${isFav ? '★ Favorited' : 'Favorite'}</span>
                </div>
                <small>${esc(f.category || 'Formula')}</small>
                <code>${esc(f.latex)}</code>
            </button>
        `;
    }).join('');
}

function getCustomFormulas() {
    return JSON.parse(localStorage.getItem('qb_custom_formulas_v1') || '[]');
}

function saveCustomFormulaFromModal() {
    const name = $('customFormulaName').value.trim();
    const category = $('customFormulaCategory').value.trim() || 'Custom';
    const latex = $('latexInput').value.trim();
    if (!name || !latex) return toast('Name and LaTeX are required');
    const formulas = getCustomFormulas().filter(f => f.latex !== latex);
    formulas.unshift({ id: `custom_${Date.now()}`, name, category, latex });
    localStorage.setItem('qb_custom_formulas_v1', JSON.stringify(formulas));
    toast('Custom equation saved');
    openTool('equation', latex);
}

function getFavoriteFormulas() {
    return JSON.parse(localStorage.getItem('qb_favorite_formulas_v1') || '[]');
}

function toggleFavoriteFormula(latex) {
    const favorites = getFavoriteFormulas();
    const next = favorites.includes(latex) ? favorites.filter(v => v !== latex) : [latex, ...favorites];
    localStorage.setItem('qb_favorite_formulas_v1', JSON.stringify(next));
}

async function renderMathAndDiagrams(root) {
    root.querySelectorAll('.math-token').forEach(token => {
        const latex = token.dataset.latex;
        if (latex && window.katex) token.innerHTML = window.katex.renderToString(latex, { throwOnError: false, displayMode: token.dataset.display === 'block' });
    });
    if (!window.mermaid) return;
    for (const token of root.querySelectorAll('.mermaid-token')) {
        const code = token.dataset.code || token.textContent;
        try {
            const { svg } = await window.mermaid.render(`qb_card_${Date.now()}_${Math.random().toString(16).slice(2)}`, code);
            token.innerHTML = svg;
        } catch {
            token.innerHTML = '<code>Diagram error</code>';
        }
    }
}

function invalidateImportPreview(message = 'CSV changed. Click Preview before importing.') {
    importPreviewVersion++;
    importPreviewCsv = null;
    importPreviewUserUid = null;
    importRows = [];
    $('confirmImportBtn').disabled = true;
    $('importActionStatus').textContent = message;
    els.importPreview.textContent = message;
}

async function previewImport() {
    $('aiPromptBuilder').open = false;
    const csv = $('csvPasteInput').value;
    const previewUserUid = currentUser?.uid || null;
    invalidateImportPreview('Loading taxonomy for preview…');
    const version = importPreviewVersion;
    try {
        const snapshot = await getDocs(collection(db, COLLECTIONS.taxonomy));
        taxonomy = snapshot.docs.map(d => ({ id: d.id, ...d.data() })).sort(sortTaxonomyNodes);
        taxonomyById = new Map(taxonomy.map(node => [node.id, node]));
    } catch {
        if (version !== importPreviewVersion) return;
        $('importActionStatus').textContent = 'Could not load taxonomy. Retry Preview before importing.';
        els.importPreview.textContent = 'Could not load taxonomy. Retry Preview before importing.';
        return;
    }
    if (version !== importPreviewVersion || $('csvPasteInput').value !== csv || (currentUser?.uid || null) !== previewUserUid) return;
    const result = parseCsvQuestions(csv);
    importRows = result.rows;
    importPreviewCsv = csv;
    importPreviewUserUid = previewUserUid;
    $('confirmImportBtn').disabled = !importRows.length || !currentUser;
    $('importActionStatus').textContent = !currentUser ? 'Sign in to import the previewed rows.' : !importRows.length ? 'No valid rows to import. Fix the CSV and click Preview again.' : `${importRows.length} valid rows previewed. Ready to import.`;
    const invalidSection = result.errors.length ? buildInvalidCsvSection(csv, result.errors) : '';
    els.importPreview.innerHTML = `
        <strong>${importRows.length} valid row${importRows.length === 1 ? '' : 's'}</strong>
        <p>Preview only. Firestore changes happen when you click Import Valid Rows.</p>
        ${renderValidImportTable(importRows)}
        ${renderImportTaxonomyPlan(importRows)}
        ${result.errors.length ? `
            <section class="card-answer">
                <strong>Invalid CSV rows</strong>
                <button class="btn" type="button" id="copyInvalidCsvBtn">Copy Invalid CSV Rows</button>
                <p id="copyInvalidCsvStatus" role="status" aria-live="polite"></p>
                ${formatImportErrors(result.errors)}
                <pre id="invalidCsvText" tabindex="0" role="region" aria-label="Invalid CSV rows, scroll horizontally to read all columns">${esc(invalidSection)}</pre>
            </section>` : ''}
    `;
    if (result.errors.length) {
        $('copyInvalidCsvBtn').addEventListener('click', () => copyTextToClipboard(
            invalidSection, $('copyInvalidCsvStatus'), $('invalidCsvText')
        ));
    }
    await renderMathAndDiagrams(els.importPreview);
}

function renderValidImportTable(rows) {
    if (!rows.length) return '<p>No valid questions to import.</p>';
    const columns = [
        ['Type', row => row.type],
        ['Class / Subject / Chapter / Topic', row => Object.values(row.taxonomyLabels).join(' / ')],
        ['Difficulty', row => row.difficulty],
        ['Question', row => sanitizeRich(row.promptHtml || ''), true],
        ['Options', row => row.options.map((option, i) => `<div class="import-option"><strong>${LABELS[i]}:</strong> ${sanitizeRich(option.html || '')}${option.correct ? ' <strong>(correct)</strong>' : ''}</div>`).join(''), true],
        ['Answer', row => answerHtml(row), true],
        ['Section ID', row => row.sectionId],
        ['Verified', row => String(row.verified)],
        ['Explanation', row => sanitizeRich(csvRichText(row.explanation || '')), true],
        ['Explanation URL', row => row.explanationUrl],
        ['Skill', row => row.skill],
        ['ACTFL Level', row => row.actfl_level],
        ['ACTFL Sublevel', row => row.actfl_sublevel],
        ['ACTFL Mode', row => row.actfl_mode],
        ['Translations', row => renderImportTranslations(row.translations), true]
    ];
    return `<div class="import-table-scroll" tabindex="0" role="region" aria-label="Valid questions preview, scroll horizontally to see all columns"><table class="import-table"><caption>Valid questions to import</caption>
        <thead><tr><th scope="col">#</th>${columns.map(([label]) => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((row, index) => `<tr><th scope="row">${index + 1}</th>${columns.map(([, value, rich]) => `<td>${rich ? value(row) : esc(value(row) || '')}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
}

function renderImportTranslations(translations = {}) {
    const richText = value => sanitizeRich(csvRichText(value || ''));
    return Object.entries(translations).map(([language, translation]) => `
        <div class="import-translation">
            <strong>${esc(language)}</strong>
            <div><strong>Question:</strong> ${richText(translation.question)}</div>
            ${translation.answer ? `<div><strong>Answer:</strong> ${richText(translation.answer)}</div>` : ''}
            ${(translation.options || []).map((option, index) => option ? `<div><strong>${LABELS[index]}:</strong> ${richText(option)}</div>` : '').join('')}
            ${translation.explanation ? `<div><strong>Explanation:</strong> ${richText(translation.explanation)}</div>` : ''}
        </div>
    `).join('');
}

function renderImportTaxonomyPlan(rows) {
    const missing = new Map();
    rows.forEach(row => buildTaxonomyPath(row.taxonomyLabels).nodes.forEach(node => {
        if (!taxonomyById.has(node.id)) missing.set(node.id, node);
    }));
    if (!missing.size) return '<h3>Taxonomy to create (0)</h3><p>No new taxonomy entries are needed.</p>';
    return `<h3>Taxonomy to create (${missing.size})</h3>
        <div class="import-table-scroll" tabindex="0" role="region" aria-label="Taxonomy preview, scroll horizontally to see all columns"><table class="import-table"><thead><tr><th scope="col">Type</th><th scope="col">Label</th><th scope="col">Document ID</th><th scope="col">Parent ID</th></tr></thead>
        <tbody>${Array.from(missing.values()).map(node => `<tr><td>${esc(node.type)}</td><td>${esc(node.label)}</td><td>${esc(node.id)}</td><td>${esc(node.parentId || '—')}</td></tr>`).join('')}</tbody></table></div>`;
}

function buildInvalidCsvSection(csv, errors) {
    const csvRows = parseCsv(csv);
    const rowNumbers = new Set(errors.map(error => typeof error === 'string'
        ? Number(error.match(/^Row (\d+):/)?.[1])
        : error.row).filter(Number.isInteger));
    const invalidRows = csvRows.filter((_, index) => rowNumbers.has(index + 1));
    // Errors are already shown above the CSV. Keep the displayed/copied CSV importable.
    return invalidRows.length ? toCsv([csvRows[0], ...invalidRows]) : csv;
}

async function confirmImport() {
    if (!currentUser) return toast('Sign in to import');
    if (importPreviewCsv === null || importPreviewCsv !== $('csvPasteInput').value || importPreviewUserUid !== currentUser.uid || !importRows.length) {
        $('confirmImportBtn').disabled = true;
        $('importActionStatus').textContent = 'Click Preview to review the current CSV before importing.';
        els.importPreview.textContent = 'Click Preview to review the current CSV before importing.';
        return;
    }
    const selectedListId = els.importListSelect.value;
    if (!selectedListId && !window.confirm(`Import ${importRows.length} valid row${importRows.length === 1 ? '' : 's'} without adding to a list? The questions will be saved in the question bank only.`)) return;
    const rowsToImport = importRows.slice();
    invalidateImportPreview('Importing the previewed rows…');
    const importedQuestionIds = [];
    const taxonomyPathCache = new Map();
    for (const row of rowsToImport) {
        const { taxonomyLabels, ...question } = row;
        const cacheKey = taxonomyPathCacheKey(taxonomyLabels);
        if (!taxonomyPathCache.has(cacheKey)) {
            taxonomyPathCache.set(cacheKey, ensureTaxonomyPath(taxonomyLabels));
        }
        const taxonomyIds = await taxonomyPathCache.get(cacheKey);
        const createdQuestion = await addDoc(collection(db, COLLECTIONS.questions), {
            ...question,
            ...taxonomyIds,
            authorUid: currentUser.uid,
            authorName: currentUser.displayName || currentUser.email || 'Teacher',
            status: 'published',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
        importedQuestionIds.push(createdQuestion.id);
    }
    if (selectedListId && importedQuestionIds.length) {
        await updateDoc(doc(db, COLLECTIONS.lists, selectedListId), {
            questionIds: arrayUnion(...importedQuestionIds),
            updatedAt: serverTimestamp()
        });
    }
    els.importDialog.close();
    $('csvPasteInput').value = '';
    updateCsvLineCount();
    $('csvFileInput').value = '';
    els.importListSelect.value = '';
    invalidateImportPreview('Import complete. Paste or upload CSV, then click Preview before importing again.');
    toast(selectedListId ? 'Questions imported and added to list' : 'Questions imported');
    loadQuestionPage(0);
}

function renderQuestionListOptions(selected = $('questionListSelect').value) {
    const available = activeLists().filter(list => list.ownerUid === currentUser?.uid);
    $('questionListSelect').innerHTML = `<option value="">Do not add to a list</option>${available.map(list => `<option value="${esc(list.id)}">${esc(list.name)}</option>`).join('')}<option value="__new__">+ Create new list</option>`;
    $('questionListSelect').value = selected === '__new__' || available.some(list => list.id === selected) ? selected : '';
    const creating = $('questionListSelect').value === '__new__';
    $('questionNewListField').hidden = !creating;
    $('questionNewListName').required = creating;
}

function renderImportListOptions() {
    if (!els.importListSelect) return;
    const selected = els.importListSelect.value;
    const availableLists = activeLists();
    els.importListSelect.innerHTML = `
        <option value="">Do not add to a list</option>
        ${availableLists.map(list => `<option value="${list.id}">${esc(list.name)}</option>`).join('')}
    `;
    els.importListSelect.value = availableLists.some(list => list.id === selected) ? selected : '';
    els.importListSelect.disabled = !currentUser || !availableLists.length;
}

function renderListFilterOptions() {
    const selected = new Set(getSelectedListIds());
    els.listFilter.innerHTML = lists.length
        ? lists.map(list => `<option value="${list.id}">${esc(list.name)}${list.status === 'archived' ? ' (Archived)' : ''}</option>`).join('')
        : '<option value="" disabled>No lists available</option>';
    Array.from(els.listFilter.options).forEach(option => {
        option.selected = selected.has(option.value);
    });
    els.listFilter.disabled = !currentUser || !lists.length;
    $('listFilterMode').disabled = els.listFilter.disabled;
}

// Interpret only explicit notation markers; arbitrary CSV HTML remains escaped.
function csvRichText(value) {
    const text = String(value || '');
    const markers = /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|\[mermaid\]([\s\S]*?)\[\/mermaid\]|(!\[([^\]\r\n]*)\]\((data:image\/[^)\s]+)\))/gi;
    // Some AI outputs drop the delimiter backslashes but retain LaTeX commands.
    // Recognize only clear notation here; ordinary parenthetical prose stays text.
    const escapedText = value => {
        let result = '', position = 0;
        for (const match of value.matchAll(/\(([^()\r\n]+)\)/g)) {
            result += esc(value.slice(position, match.index));
            const latex = match[1].trim();
            const looksLikeMath = /\\(?:circ|frac|dfrac|tfrac|sqrt|pi|theta|alpha|beta|gamma|times|div|cdot|pm|leq|geq|neq|angle|triangle|sin|cos|tan|log|ln|sum|int|infty)\b/.test(latex)
                || /^[A-Za-z0-9+\-*/=^_{}.,\s]+$/.test(latex) && /[A-Za-z0-9}]\s*\^\s*(?:\{[^{}]+\}|[A-Za-z0-9+-]+)/.test(latex);
            result += looksLikeMath
                ? `<span class="math-token" data-latex="${esc(latex)}" data-display="inline" contenteditable="false">${esc(latex)}</span>`
                : esc(match[0]);
            position = match.index + match[0].length;
        }
        return result + esc(value.slice(position));
    };
    let html = '', offset = 0;
    for (const match of text.matchAll(markers)) {
        html += escapedText(text.slice(offset, match.index));
        if (match[4] !== undefined) {
            html += csvMarkdownImage(match[5], match[6], sanitizeInlineSvg) || esc(match[4]);
        } else if (match[3] !== undefined) {
            const code = match[3].trim();
            html += `<div class="mermaid-token" data-code="${esc(code)}"><pre>${esc(code)}</pre></div>`;
        } else {
            const latex = (match[1] ?? match[2]).trim();
            html += `<span class="math-token" data-latex="${esc(latex)}" data-display="${match[2] !== undefined ? 'block' : 'inline'}" contenteditable="false">${esc(latex)}</span>`;
        }
        offset = match.index + match[0].length;
    }
    return html + escapedText(text.slice(offset));
}

function parseCsvQuestions(text) {
    const rows = parseCsv(text);
    const errors = [];
    if (rows.length < 2) return { rows: [], errors: ['No CSV rows found'] };
    const headers = rows[0].map(h => h.trim().toLowerCase());
    const duplicateHeaders = [...new Set(headers.filter((header, index) => headers.indexOf(header) !== index))];
    if (headers.some(header => !header) || duplicateHeaders.length) {
        return { rows: [], errors: [`CSV header names must be non-empty and unique.${duplicateHeaders.length ? ` Duplicate headers: ${duplicateHeaders.join(', ')}.` : ''}`] };
    }
    const parsed = [];
    rows.slice(1).forEach((cells, index) => {
        if (!cells.some(cell => cell.trim())) return;
        if (cells.length !== headers.length) {
            errors.push({
                row: index + 2,
                field: 'CSV columns',
                message: `Expected ${headers.length} columns, received ${cells.length}. Values may be shifted into the wrong fields.`,
                details: [
                    'Keep one cell for every header, including empty optional and non-applicable fields.',
                    'Quote cells containing commas or line breaks; escape a double quote as two double quotes.',
                    'Do not add or remove cells within a row. Optional columns can only be omitted from the header and every row together.'
                ]
            });
            return;
        }
        const row = Object.fromEntries(headers.map((h, i) => [h, cells[i] || '']));
        const type = normalizeType(row.type || 'mcq');
        const taxonomyLabels = {
            className: row.class || '',
            subject: row.subject || '',
            chapter: row.chapter || '',
            topic: row.topic || ''
        };
        const question = {
            type,
            taxonomyLabels,
            difficulty: row.difficulty || 'Medium',
            promptHtml: csvRichText(row.question || ''),
            options: [],
            trueAnswer: true,
            fibBanks: [],
            shortAnswerHtml: '',
            translations: {}
        };
        if (!taxonomyLabels.className || !taxonomyLabels.subject || !taxonomyLabels.chapter || !taxonomyLabels.topic || !row.question) {
            errors.push(`Row ${index + 2}: missing class, subject, chapter, topic, or question`);
            return;
        }
        const metadataError = importQuestionMetadata(row, question);
        if (metadataError) {
            errors.push(`Row ${index + 2}: ${metadataError}`);
            return;
        }
        if (type === 'mcq') {
            const correct = splitMulti(row.correct_options).map(v => v.toUpperCase());
            question.options = LABELS.map(label => ({
                html: csvRichText(row[`option_${label.toLowerCase()}`] || ''),
                correct: correct.includes(label)
            }));
            if (question.options.some(o => !stripHtml(o.html) && !o.html.includes('class="svg-token"') && !o.html.includes('class="csv-embedded-image"')) || !question.options.some(o => o.correct)) {
                errors.push(`Row ${index + 2}: MCQ needs four options and at least one correct option`);
                return;
            }
        } else if (type === 'true_false') {
            question.trueAnswer = String(row.true_false_answer || '').toLowerCase() !== 'false';
        } else if (type === 'fib') {
            question.fibBanks = parseFibBanks(row.fib_banks);
            if (!question.fibBanks.length) {
                errors.push(fibBankImportError(index + 2, row));
                return;
            }
        } else {
            question.shortAnswerHtml = csvRichText(row.short_answer || row.translated_answer || '');
        }
        if (row.language) {
            question.translations[row.language] = {
                question: row.translated_question || '',
                answer: row.translated_answer || '',
                explanation: row.translated_explanation || '',
                options: LABELS.map(label => row[`translated_option_${label.toLowerCase()}`] || '')
            };
        }
        parsed.push(question);
    });
    return { rows: parsed, errors };
}

function importQuestionMetadata(row, question) {
    // CSV headers are normalized to lowercase; preserve Firestore's field names.
    for (const field of ['sectionId', 'explanation', 'explanationUrl']) {
        question[field] = (row[field.toLowerCase()] || '').trim();
    }
    const verified = (row.verified || '').trim().toLowerCase();
    if (verified && !['true', 'false'].includes(verified)) return 'verified must be true or false';
    question.verified = verified === 'true';
    for (const [field, values] of Object.entries(QUESTION_METADATA_VALUES)) {
        let value = (row[field] || '').trim();
        if (field === 'actfl_level') {
            const normalized = value.replace(/\s+/g, ' ').toLowerCase();
            value = ['', 'n/a', 'na', 'none', 'null', 'not applicable', '-'].includes(normalized)
                ? ''
                : values.find(option => option.toLowerCase() === normalized) || value;
        }
        if (value && !values.includes(value)) return `${field} is optional and can be omitted or left blank. If provided, use one of: ${values.join(', ')}. Received: "${value}".`;
        question[field] = value;
    }
    const level = question.actfl_level;
    const sublevel = question.actfl_sublevel;
    if (['Superior', 'Distinguished'].includes(level) && sublevel) {
        return 'actfl_sublevel must be blank for Superior or Distinguished';
    }
    return '';
}

function fibBankImportError(rowNumber, row) {
    const value = String(row.fib_banks || '').trim();
    const details = [
        'FIB needs answer banks in the fib_banks column.',
        'Use one bank per blank and separate banks with semicolons.',
        'Inside a bank, write a label, colon, then accepted answers separated by |.',
        'Example: Blank 1:0|zero;Blank 2:100|one hundred'
    ];
    if (!value) {
        details.unshift('The fib_banks cell is empty.');
    } else if (!value.includes(':')) {
        details.unshift(`Received "${value}", but no blank label separator ":" was found.`);
    } else {
        details.unshift(`Received "${value}", but no accepted answers could be parsed.`);
    }
    return {
        row: rowNumber,
        field: 'fib_banks',
        message: 'FIB needs answer banks',
        details
    };
}

function formatImportErrors(errors) {
    const uniqueErrors = [...new Map(errors.map(error => [typeof error === 'string' ? error : JSON.stringify(error), error])).values()];
    return uniqueErrors.map(error => {
        if (typeof error === 'string') return `<div>${esc(error)}</div>`;
        return `
            <div class="import-error">
                <strong>Row ${esc(error.row)}: ${esc(error.message)}</strong>
                <div>Column: <code>${esc(error.field)}</code></div>
                <ul>${(error.details || []).map(detail => `<li>${esc(detail)}</li>`).join('')}</ul>
            </div>
        `;
    }).join('');
}

function parseFibBanks(value) {
    return String(value || '').split(';').map((bank, index) => {
        const [label, answers] = bank.includes(':') ? bank.split(/:(.*)/).filter(Boolean) : [`Blank ${index + 1}`, bank];
        return { label: label.trim(), answers: splitMulti(answers) };
    }).filter(bank => bank.answers.length);
}

function countCsvInputLines(value) {
    const text = String(value || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    const total = text.trim() ? text.split('\n').length : 0;
    return { total, excludingHeader: Math.max(0, total - 1) };
}

function updateCsvLineCount() {
    const counts = countCsvInputLines($('csvPasteInput').value);
    $('csvLineCount').textContent = `Total lines: ${counts.total} · Excluding header: ${counts.excludingHeader}`;
}

function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        const next = text[i + 1];
        if (ch === '"' && quoted && next === '"') {
            cell += '"';
            i += 1;
        } else if (ch === '"') {
            quoted = !quoted;
        } else if (ch === ',' && !quoted) {
            row.push(cell);
            cell = '';
        } else if ((ch === '\n' || ch === '\r') && !quoted) {
            if (ch === '\r' && next === '\n') i += 1;
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
        } else {
            cell += ch;
        }
    }
    row.push(cell);
    rows.push(row);
    return rows;
}

function loadCsvFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    invalidateImportPreview('Loading CSV file. Click Preview after it loads.');
    const fileVersion = importPreviewVersion;
    const reader = new FileReader();
    reader.onload = () => {
        if (fileVersion !== importPreviewVersion) return;
        $('csvPasteInput').value = reader.result;
        updateCsvLineCount();
        invalidateImportPreview('CSV file loaded. Click Preview before importing.');
    };
    reader.readAsText(file);
}

function exportFilteredCsv() {
    const rows = [TEMPLATE_HEADERS];
    getFilteredQuestions().forEach(q => {
        const base = [
            q.type,
            taxonomyLabel(q, 'class'),
            taxonomyLabel(q, 'subject'),
            taxonomyLabel(q, 'chapter'),
            taxonomyLabel(q, 'topic'),
            q.difficulty,
            stripHtml(displayPrompt(q)),
            stripHtml(q.options?.[0]?.html),
            stripHtml(q.options?.[1]?.html),
            stripHtml(q.options?.[2]?.html),
            stripHtml(q.options?.[3]?.html),
            (q.options || []).map((o, i) => o.correct ? LABELS[i] : '').filter(Boolean).join('|'),
            q.type === 'true_false' ? (q.trueAnswer ? 'true' : 'false') : '',
            q.type === 'fib' ? (q.fibBanks || []).map(b => `${b.label}:${(b.answers || []).join('|')}`).join(';') : '',
            stripHtml(q.shortAnswerHtml),
            '',
            '',
            '',
            '',
            '',
            '',
            ''
        ];
        base.push(q.sectionId || '', typeof q.verified === 'boolean' ? String(q.verified) : '', q.explanation || '', q.explanationUrl || '', q.skill || '', q.actfl_level || '', q.actfl_sublevel || '', q.actfl_mode || '', '');
        rows.push(base);
        Object.entries(q.translations || {}).forEach(([lang, t]) => {
            const translated = [...base];
            translated[15] = lang;
            translated[16] = t.question || '';
            translated[17] = t.answer || '';
            translated[TEMPLATE_HEADERS.indexOf('translated_explanation')] = t.explanation || '';
            LABELS.forEach((_, i) => translated[18 + i] = t.options?.[i] || '');
            rows.push(translated);
        });
    });
    downloadBlob(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), 'question-bank-export.csv');
}

function downloadTemplateCsv() {
    const examples = [
        {
            type: 'mcq', class: 'IX', subject: 'English', chapter: 'Reading', topic: 'Everyday Activities', difficulty: 'Easy',
            question: 'Read: "Ravi walks to school every morning." How does Ravi travel to school?',
            option_a: 'On foot', option_b: 'By bus', option_c: 'By bicycle', option_d: 'By car', correct_options: 'A',
            language: 'Telugu', translated_question: 'చదవండి: "రవి ప్రతి ఉదయం పాఠశాలకు నడిచి వెళ్తాడు." రవి పాఠశాలకు ఎలా వెళ్తాడు?',
            translated_explanation: 'రవి నడిచి వెళ్తాడని వాక్యం చెబుతోంది.', translated_answer: 'నడిచి', translated_option_a: 'నడిచి', translated_option_b: 'బస్సులో', translated_option_c: 'సైకిల్‌పై', translated_option_d: 'కారులో',
            sectionId: 'example_class_ix_section_a', verified: 'false',
            explanation: 'The passage says Ravi walks, so "On foot" is correct.',
            explanationUrl: 'https://example.com/explanations/reading-everyday-activities',
            skill: 'Reading', actfl_level: 'Novice', actfl_sublevel: 'Low', actfl_mode: 'Interpretive'
        },
        {
            type: 'fib', class: 'IX', subject: 'English', chapter: 'Listening', topic: 'Introductions', difficulty: 'Easy',
            question: 'Teacher reads aloud: "My name is Ravi. I live in Hyderabad." Complete: His name is ____ and he lives in ____.',
            fib_banks: 'Blank 1:Ravi;Blank 2:Hyderabad',
            language: 'Telugu', translated_question: 'ఉపాధ్యాయుడు బిగ్గరగా చదవాలి: "నా పేరు రవి. నేను హైదరాబాద్‌లో నివసిస్తున్నాను." పూర్తి చేయండి: అతని పేరు ____ మరియు అతను ____ లో నివసిస్తున్నాడు.',
            translated_explanation: 'పరిచయంలో పేరు రవి అని, నగరం హైదరాబాద్ అని చెప్పారు.', translated_answer: 'రవి; హైదరాబాద్', sectionId: 'example_class_ix_section_a', verified: 'false',
            explanation: 'The spoken introduction gives the name Ravi and the city Hyderabad.',
            explanationUrl: 'https://example.com/explanations/listening-introductions',
            skill: 'Listening', actfl_level: 'Novice', actfl_sublevel: 'Mid', actfl_mode: 'Interpretive'
        },
        {
            type: 'true_false', class: 'IX', subject: 'English', chapter: 'Speaking', topic: 'Greetings', difficulty: 'Easy',
            question: 'In a spoken conversation, "How are you?" asks how the other person is feeling.', true_false_answer: 'true',
            language: 'Telugu', translated_question: 'మౌఖిక సంభాషణలో "మీరు ఎలా ఉన్నారు?" అని అడగడం అవతలి వ్యక్తి ఎలా ఉన్నారో తెలుసుకోవడానికి ఉపయోగిస్తారు.',
            translated_explanation: 'ఈ పలకరింపు అవతలి వ్యక్తి క్షేమాన్ని అడుగుతుంది.', translated_answer: 'నిజం', sectionId: 'example_class_ix_section_a', verified: 'false',
            explanation: 'This greeting asks about the other person’s well-being and invites a response.',
            explanationUrl: 'https://example.com/explanations/speaking-greetings',
            skill: 'Speaking', actfl_level: 'Novice', actfl_sublevel: 'High', actfl_mode: 'Interpersonal'
        },
        {
            type: 'short_answer', class: 'IX', subject: 'English', chapter: 'Writing', topic: 'Personal Introductions', difficulty: 'Medium',
            question: 'Write three sentences introducing yourself, your city, and one hobby.',
            short_answer: 'My name is Ravi. I live in Hyderabad. I enjoy reading books.',
            language: 'Telugu', translated_question: 'మీ పేరు, మీ నగరం మరియు మీకు ఇష్టమైన ఒక అభిరుచి గురించి మూడు వాక్యాలు రాయండి.',
            translated_explanation: 'పేరు, నగరం మరియు అభిరుచిని తెలిపే స్పష్టమైన వాక్యాలను అంగీకరించండి.', translated_answer: 'నా పేరు రవి. నేను హైదరాబాద్‌లో నివసిస్తున్నాను. నాకు పుస్తకాలు చదవడం ఇష్టం.',
            sectionId: 'example_class_ix_section_a', verified: 'false',
            explanation: 'Accept clear sentences that state a name, a city, and a hobby; answers will vary.',
            explanationUrl: 'https://example.com/explanations/writing-personal-introductions',
            skill: 'Writing', actfl_level: 'Intermediate', actfl_sublevel: 'Low', actfl_mode: 'Presentational'
        }
    ];
    const sample = [TEMPLATE_HEADERS, ...examples.map(example => TEMPLATE_HEADERS.map(header => example[header] ?? ''))];
    downloadBlob(new Blob([toCsv(sample)], { type: 'text/csv;charset=utf-8' }), 'question-bank-template.csv');
}

function renderPrompt() {
    const headers = TEMPLATE_HEADERS.join(',');
    const className = selectedPromptLabel('promptClass');
    const subject = selectedPromptLabel('promptSubject');
    const chapter = selectedPromptLabel('promptChapter');
    const topics = selectedPromptLabels('promptTopic');
    const typeRequirement = promptTypeRequirement();
    const allTypesZero = ['pickMcqCount', 'pickFibCount', 'pickShortAnswerCount', 'pickTrueFalseCount'].every(id => promptTypeCount(id) === 0);
    const includeImagePaper = $('promptImagePaper')?.checked || false;
    const outputRequirement = promptOutputRequirement(includeImagePaper, allTypesZero);
    $('promptCountStatus').textContent = allTypesZero
        ? 'All types are 0. Set a positive count or leave a count blank for Auto to generate questions.'
        : '0 excludes a type; leave a count blank for Auto.';
    const diagramFormat = document.querySelector('input[name="promptDiagramFormat"]:checked')?.value || 'none';
    const diagramRequirement = promptDiagramRequirement(diagramFormat);
    const difficulty = $('promptDifficulty')?.value || 'Mixed';
    const customRequirements = $('promptCustomRequirements')?.value.trim() || '';
    const classRequirement = className ? `- class must be "${className}".` : '- select a class from the taxonomy before generating final CSV.';
    const subjectRequirement = subject ? `- subject must be "${subject}".` : '- select a subject from the selected class before generating final CSV.';
    const chapterRequirement = chapter ? `- chapter must be "${chapter}".` : '- select a chapter from the selected subject before generating final CSV.';
    const topicRequirement = topics.length
        ? `- each row's topic field must be exactly one of: ${topics.map(topic => `"${topic}"`).join(', ')}.`
        : '- select at least one topic from the selected chapter before generating final CSV.';
    const missingTaxonomy = [!className && 'class', !subject && 'subject', !chapter && 'chapter', !topics.length && 'topic'].filter(Boolean);
    const taxonomyReadiness = missingTaxonomy.length
        ? `- Missing required selections: ${missingTaxonomy.join(', ')}. Ask only for these missing labels before generating CSV. No taxonomy IDs or additional taxonomy fields are required.`
        : '- Taxonomy selection is complete. The class, subject, chapter, and allowed topic labels above are all the required taxonomy values. Generate the CSV now; do not ask for additional taxonomy labels, IDs, or confirmation. The importer resolves IDs; leave sectionId blank unless an existing ID was explicitly supplied.';
    const difficultyRequirement = difficulty === 'Mixed'
        ? '- include a balanced spread of Easy, Medium, and Hard questions.\n- each row\'s difficulty field must be exactly one of Easy, Medium, or Hard. Do not use Mixed as a row difficulty.'
        : `- difficulty must be "${difficulty}".\n- each row's difficulty field must exactly match "${difficulty}".`;
    els.aiPromptText.textContent = `Create import-ready question bank rows as CSV for students in India.${includeImagePaper && !allTypesZero ? ' Also create an image question paper from exactly the same final questions.' : ''}
Use exactly these headers:
${headers}

Requirements:
- Use only the existing taxonomy selected in the AI Prompt Builder, as listed below. Do not create, invent, rename, translate, abbreviate, or substitute any class, subject, chapter, or topic labels.
- Copy taxonomy labels exactly, preserving spelling, capitalization, punctuation, and spacing. Put labels in the CSV taxonomy columns, not document IDs.
${classRequirement}
${subjectRequirement}
${chapterRequirement}
${topicRequirement}
- Each row must use the selected class, subject, and chapter together, and exactly one of the selected topics. Do not add topics based on the question content or combine multiple topics in one cell.
${taxonomyReadiness}
- Hindi translations belong only in the translation columns; keep class, subject, chapter, and topic labels exactly as selected.
${difficultyRequirement}
${typeRequirement}
- Write age-appropriate questions for students in India, aligned with the selected class, subject, chapter, and topics. Use familiar Indian contexts, names, places, metric units, and Indian rupees (₹) where relevant.
- Keep the original question, options, and model answer in clear English and provide accurate Hindi translations in Devanagari for every row.
- Respect exact question counts and zero exclusions above. For Auto counts only, prefer more FIB and short_answer rows when those types are allowed; do not change explicitly requested counts.
- MCQ rows must have option_a through option_d and correct_options as A, B, C, D, or multiple letters separated by |.
- Randomize the option order independently for each MCQ so the correct answer is not consistently in the same position. Across the set, spread single-correct answers approximately evenly over A, B, C, and D in an unpredictable order; do not use a repeating cycle such as A, B, C, D or a fixed correct-letter pattern. Do not force equal counts for very small sets.
- For multiple-correct MCQs, vary the correct-letter combinations without a recurring pattern. After ordering the options, recompute correct_options from the final A-D positions and keep each Hindi translated option paired with its English option. Verify that the answer key and explanation still match the final option order.
- Make distractors plausible and similar in length, grammar, and detail to the correct answer so wording does not reveal it. Avoid order-dependent choices such as "all of the above", "both A and B", or references to another option's letter, which become invalid when shuffled.
- Use LaTeX when mathematical notation helps students read a formula, fraction, equation, power, root, or symbol. In question, option_a through option_d, and short_answer cells, enclose inline math in \( ... \) and display math in \[ ... \]. For example: Find \(x\) if \(2x+3=11\). Use KaTeX-compatible LaTeX, with no document preamble or packages. Use ordinary text when notation adds no value.
${diagramRequirement}
- A question diagram must not reveal the correct answer or label it as correct. Keep all MCQ choices equally formatted so notation or diagrams do not identify the answer. In Hindi translation cells, preserve the mathematical formulas and diagram relationships; translate surrounding prose and diagram labels as appropriate.
- Notation markers are literal CSV cell content, not extra columns or Markdown code fences. Do not output raw HTML or separate LaTeX/Mermaid code blocks. Keep each diagram on one physical line; use Mermaid semicolons or a single continuous Markdown data URL as appropriate. Preserve single LaTeX backslashes in the CSV (CSV is not JSON); double only CSV quotation marks as required. Validate formulas, diagram syntax, and the final CSV column count before returning it.
- FIB rows may contain multiple answer banks in fib_banks like "Blank 1:answer one|answer two;Blank 2:answer".
- Set language to Hindi for every row. Fill translated_question, translated_answer, and translated_explanation with Hindi translations of the question, answer, and teacher-facing explanation; for MCQs, also fill translated_option_a through translated_option_d in the same order as the English options. Preserve mathematical notation, numbers, blank positions, and the correct answers. Leave translated option columns blank for non-MCQ rows.
- sectionId must be a supplied existing classSections document ID; leave blank if none is supplied. Never invent IDs.
- verified must be false for AI-generated questions pending teacher review.
- explanation must contain a teacher-facing explanation of the answer.
- explanationUrl is optional; use only a supplied or verified explanation URL, otherwise leave blank.
- skill stores the LSRW skill: ${QUESTION_METADATA_VALUES.skill.join(', ')}. Choose the skill assessed, or leave blank when not applicable.
- actfl_level is optional and can be omitted or left blank. For this CSV, keep the header and leave the cell blank when not applicable. If provided, use exactly one of: ${QUESTION_METADATA_VALUES.actfl_level.join(', ')}.
- actfl_sublevel is optional and can be omitted or left blank. When provided for Novice, Intermediate, or Advanced, use Low, Mid, or High. Leave blank for Superior, Distinguished, or an empty actfl_level. Store the level and sublevel separately, for example actfl_level=Novice and actfl_sublevel=Low; never put "Novice Low" in actfl_level.
- actfl_mode must be one of ${QUESTION_METADATA_VALUES.actfl_mode.join(', ')}; leave blank when not applicable.
- Do not invent authorUid, authorName, createdAt, updatedAt, or status columns; the importer assigns these. Taxonomy IDs are resolved from the selected class, subject, chapter, and topic labels.
- Produce exactly ${TEMPLATE_HEADERS.length} cells in every data row, in the exact header order above. Include the header exactly once. Optional fields may have empty values, but their cells must not be omitted. Do not add extra separators or append values after the last column.
- Construct each row by mapping named fields to the headers, then serialize it as CSV. Quote every cell, including empty cells as ""; escape a double quote inside a value as two double quotes. Commas inside quoted sentences are content, not column separators.
- Keep type-specific values only in their designated columns: MCQ uses option_a through option_d and correct_options; true_false uses true_false_answer (true or false); fib uses fib_banks; short_answer uses short_answer. Leave other types' answer columns empty. translated_answer belongs only in its translation column.
- Keep sectionId, verified, explanation, explanationUrl, skill, actfl_level, actfl_sublevel, actfl_mode, and translated_explanation in their exact positions. Never put an explanation or true/false value in skill, or a skill such as Writing in actfl_level. Use English enum values even when the explanation or translations are in Hindi.
- Before returning the CSV, parse it back and verify that each row has exactly ${TEMPLATE_HEADERS.length} cells, each value matches its named header, metadata enums are valid, answer keys agree with the question, and there are no duplicate question rows. Repair any shifted columns before output. Do not include validation messages, repeated error summaries, or duplicate headers in the CSV.
${outputRequirement}${customRequirements ? `

Custom requirements:
${customRequirements}

Apply these custom requirements while preserving the selected taxonomy, CSV format, and metadata rules above.` : ''}`;
    const detail = $('promptDetail')?.value || 'simple';
    if (['simplest', 'simple', 'intermediate'].includes(detail)) {
        els.aiPromptText.textContent = `Create import-ready CSV questions for students in India.
Headers (exact order):
${headers}

${classRequirement}
${subjectRequirement}
${chapterRequirement}
${topicRequirement}
- Copy selected taxonomy labels exactly; do not invent labels or IDs.
${taxonomyReadiness}
${difficultyRequirement}
${typeRequirement}
${promptDetailRequirement(detail)}
${diagramRequirement}
${outputRequirement}${customRequirements ? `\n\nCustom requirements (preserve taxonomy and CSV rules):\n${customRequirements}` : ''}`;
    }

}

function promptDetailRequirement(detail) {
    const core = `- Use clear, age-appropriate English with accurate Hindi translations (language=Hindi). Translate questions, answers, explanations, and MCQ options in their matching columns.
- MCQ: four options, correct_options=A|B etc.; true_false: true_false_answer=true/false; fib: fib_banks="Blank 1:answer|alternative;Blank 2:answer"; short_answer: short_answer. Leave other types' answer fields blank.
- Shuffle MCQ options unpredictably; keep translations paired and recompute correct letters. Avoid answer-position patterns and duplicate questions.
- Include an explanation and its Hindi translation. verified=false. Leave sectionId, explanationUrl, skill, and ACTFL fields blank unless valid supplied/applicable values are available; never invent IDs or URLs.
- Use optional KaTeX-compatible LaTeX with literal \\( ... \\) or \\[ ... \\]. Never output raw HTML.
- Include the header once and exactly ${TEMPLATE_HEADERS.length} cells per row. Map fields to headers, quote every cell (empty=""), escape internal quotes as "", and validate column alignment and answers.`;
    if (detail === 'simplest') return core;
    const simple = `${core}
- Use familiar Indian contexts, metric units, and rupees where relevant. Respect exact counts and zero exclusions; blank counts mean Auto.
- Make MCQ distractors plausible and similarly worded. Avoid "all of the above" and letter-dependent options. Keep answers and mathematical notation consistent in both languages.
- skill, if applicable: ${QUESTION_METADATA_VALUES.skill.join(', ')}. actfl_level: ${QUESTION_METADATA_VALUES.actfl_level.join(', ')}; actfl_sublevel: Low/Mid/High only for Novice/Intermediate/Advanced, otherwise blank; actfl_mode: ${QUESTION_METADATA_VALUES.actfl_mode.join(', ')}. Use English enum values.`;
    if (detail === 'simple') return simple;
    return `${simple}
- Spread single-correct MCQ answers approximately evenly across A–D without a repeating cycle; vary multiple-correct combinations. Do not force equal counts in tiny sets. Verify explanations after shuffling.
- Keep each row within its selected class, subject, chapter, and exactly one selected topic. Hindi translations must not replace taxonomy labels. Preserve numbers, formulas, blanks, and option order in translations.
- Do not reveal answers in diagrams or option formatting. Keep notation and diagram markers inside quoted CSV cells, with single LaTeX backslashes and no nested code fences.
- Generate distinct questions with varied reasoning and application. For Auto counts, prefer FIB and short answers when allowed.
- Parse the completed CSV back: check every cell against its header, type-specific fields, metadata enums, valid answers, exact counts, and duplicates. Repair shifted columns; omit validation messages and extra columns.`;
}

function promptOutputRequirement(includeImagePaper, allTypesZero) {
    if (allTypesZero) return '- All question-type counts are zero: generate no question rows. Return only the CSV header inside one csv code block. Do not generate blank question-paper images.';
    if (!includeImagePaper) return '- Return only valid CSV inside one csv code block.';
    return `- Deliver two matching outputs: (1) the import-ready CSV in exactly one csv code block and (2) a downloadable image question paper as actual PNG or JPEG page attachments outside the code block. Do not put paper images, attachment links, or commentary inside CSV cells.
- Finalize and validate the CSV first, then lay out exactly those questions in the same order and with identical wording, numbers, formulas, diagrams (when enabled), option order, and answer choices. Number questions consecutively. Do not add, omit, or duplicate questions between the two outputs.
- Use clean A4 portrait pages with a title based on the selected class, subject, chapter, and topics, readable text, clear numbering, and adequate margins and answer space. Render LaTeX as mathematical notation, not literal code. Split across multiple numbered pages when needed; never shrink everything onto an unreadable page or cut a question off at the page boundary.
- Keep correct-answer markers, answer keys, explanations, and teacher metadata out of the student paper. Keep them in their designated CSV fields.
- Use available image/document rendering tools to create the actual image pages. Do not invent base64 image data, download links, or claim to attach files that were not produced. If image creation is unavailable, still return the valid CSV and briefly state that paper images could not be generated.`;
}

function promptDiagramRequirement(format) {
    if (!['mermaid', 'base64', 'svg'].includes(format)) return '';
    const common = '- Include diagrams only when they improve understanding or assessment of the selected topic. Use only the selected diagram format; do not mix formats. Never output raw HTML, <img> tags, or raw <svg> markup.';
    if (format === 'base64') return `${common}
- Selected diagram format: Base64 image in Markdown. Use ![descriptive diagram alt text](data:image/png;base64,ACTUAL_BASE64_IMAGE_DATA) within a question, option, or short_answer cell. JPEG, GIF, and WebP are also supported. Create an accurate diagram and encode the actual image bytes; never invent base64, use placeholders, or encode prose as an image. If an image-generation/encoding tool is unavailable, omit the image and make the question self-contained in text. Keep the data URL on one line.`;
    if (format === 'svg') return `${common}
- Selected diagram format: SVG image in Markdown. Create a simple, accurate static SVG with a viewBox, readable labels, and lines/shapes suitable for the topic, then use ![descriptive diagram alt text](data:image/svg+xml,PERCENT_ENCODED_SVG) in a question, option, or short_answer cell. Percent-encode the complete SVG, including spaces, quotes, #, and parentheses; a genuine base64-encoded SVG data URL is also supported. Never output the SVG as a raw HTML element. No scripts, event handlers, external resources, foreignObject, animation, or links. If accurate encoding is unavailable, omit the image and write a self-contained text question.`;
    return `${common}
- Selected diagram format: Mermaid. In question, option, or short_answer cells, use [mermaid] ... [/mermaid]. Example: [mermaid]flowchart LR; A[Water] --> B[Heating]; B --> C[Steam];[/mermaid]. Use simple valid syntax, unique node IDs, and short labels. Do not include external links, click actions, HTML labels, or embedded images. Do not use Mermaid for precise geometry or numeric-axis plots it cannot represent accurately; use a text-only question instead.`;
}

function selectedPromptLabel(id) {
    const select = $(id);
    if (!select?.value) return '';
    return select.selectedOptions[0]?.textContent?.trim() || '';
}

function selectedPromptLabels(id) {
    const select = $(id);
    return Array.from(select?.selectedOptions || [])
        .map(option => option.textContent.trim())
        .filter(Boolean);
}

function promptTypeRequirement() {
    const types = [
        { id: 'pickMcqCount', label: 'MCQ', value: 'mcq' },
        { id: 'pickFibCount', label: 'FIB', value: 'fib' },
        { id: 'pickShortAnswerCount', label: 'Short Answer', value: 'short_answer' },
        { id: 'pickTrueFalseCount', label: 'True / False', value: 'true_false' }
    ];
    const exactTypes = types
        .map(type => ({ ...type, count: promptTypeCount(type.id) }))
        .filter(type => Number.isInteger(type.count) && type.count > 0);
    const blockedTypes = types
        .filter(type => $(type.id)?.value === '0')
        .map(type => type.value);
    const openTypes = types
        .filter(type => !exactTypes.some(exact => exact.id === type.id) && !blockedTypes.includes(type.value));
    const lines = ['- type must be one of mcq, true_false, fib, short_answer.'];

    if (blockedTypes.length === types.length) {
        lines.push('- All four question types are set to zero: create exactly 0 question rows. Return the header only; do not choose an Auto mix.');
    }
    if (exactTypes.length) {
        lines.push(`- create exactly ${exactTypes.map(type => `${type.count} ${type.value}`).join(', ')} row${exactTypes.reduce((sum, type) => sum + type.count, 0) === 1 ? '' : 's'}.`);
    }
    if (openTypes.length) {
        lines.push(`- for blank type counts, include ${openTypes.map(type => type.value).join(', ')} in a balanced mix.`);
    }
    if (blockedTypes.length) {
        lines.push(`- do not create rows with these types: ${blockedTypes.join(', ')}.`);
    }

    return lines.join('\n');
}

function promptTypeCount(id) {
    const value = $(id)?.value?.trim() || '';
    const count = Number(value);
    return value && Number.isInteger(count) ? count : null;
}

async function copyPrompt() {
    renderPrompt();
    await copyTextToClipboard(els.aiPromptText.textContent, $('copyPromptStatus'), els.aiPromptText, 'Prompt');
}

async function copyTextToClipboard(text, status, selectionTarget, label = 'Invalid CSV rows') {
    status.textContent = '';
    try {
        await navigator.clipboard.writeText(text);
        status.textContent = `${label} copied`;
        return;
    } catch {
        // Clipboard access may be unavailable or denied by the browser.
    }

    const previousFocus = document.activeElement;
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('aria-label', `${label} to copy`);
    input.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;';
    // Keep the fallback inside the modal so it can receive focus.
    els.importDialog.appendChild(input);
    let copied = false;
    try {
        input.focus();
        input.select();
        copied = document.execCommand('copy');
    } catch {
        copied = false;
    } finally {
        input.remove();
        previousFocus?.focus();
    }
    if (copied) {
        status.textContent = `${label} copied`;
        return;
    }

    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(selectionTarget);
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = `Automatic copy unavailable. ${label} selected; press Ctrl+C or ⌘C to copy.`;
}

function clearFilters() {
    $('listFilterMode').value = 'include';
    filterIds.forEach(id => {
        if (id === 'visibilityFilter') $(id).value = currentUser ? 'all' : 'published';
        else $(id).value = '';
    });
    Array.from(els.listFilter.options).forEach(option => {
        option.selected = false;
    });
    renderMetadataFilterOptions();
}

function normalizeType(value) {
    const v = String(value || '').toLowerCase().replace(/[\s-]+/g, '_');
    if (['tf', 'truefalse', 'true_false'].includes(v)) return 'true_false';
    if (['fill_in_the_blank', 'fill_blank', 'fib'].includes(v)) return 'fib';
    if (['short', 'short_answer'].includes(v)) return 'short_answer';
    return 'mcq';
}

function saveRecentFormula(latex) {
    const key = 'qb_recent_formulas_v1';
    const recent = JSON.parse(localStorage.getItem(key) || '[]').filter(v => v !== latex);
    recent.unshift(latex);
    localStorage.setItem(key, JSON.stringify(recent.slice(0, 12)));
}

function sanitizeRich(value) {
    const template = document.createElement('template');
    template.innerHTML = String(value || '');
    template.content.querySelectorAll('script, iframe, object, embed').forEach(node => node.remove());
    template.content.querySelectorAll('*').forEach(node => {
        Array.from(node.attributes).forEach(attr => {
            if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
        });
    });
    return template.innerHTML;
}

function stripHtml(value = '') {
    const div = document.createElement('div');
    div.innerHTML = String(value || '');
    return div.textContent || div.innerText || '';
}

function splitMulti(value) {
    return String(value || '').split(/[|,]/).map(v => v.trim()).filter(Boolean);
}

function toCsv(rows) {
    return rows.map(row => row.map(value => {
        const text = String(value ?? '');
        return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    }).join(',')).join('\n');
}

function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
}

function same(a, b) {
    return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

function contains(a, b) {
    return String(a || '').toLowerCase().includes(String(b || '').toLowerCase());
}

function esc(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

function cssEscape(value) {
    return window.CSS?.escape ? window.CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}

function chunk(items, size) {
    const out = [];
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
    return out;
}

function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
}
