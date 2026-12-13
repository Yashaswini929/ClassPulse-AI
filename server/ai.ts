import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiSupportKit,
  PostClassQuizQuestion,
  PracticeQuestion,
} from '../shared/types.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateTopicSupportKit(input: {
  subject: string;
  className: string;
  topicTitle: string;
  confusedPct: number;
  needExamplePct: number;
  tooFastPct: number;
  doubts: string[];
}): Promise<AiSupportKit> {
  const ai = getAiClient();

  const prompt = [
    `Subject: ${input.subject}`,
    `Class: ${input.className}`,
    `Topic needing support: ${input.topicTitle}`,
    `Live classroom telemetry: ${input.confusedPct}% confused, ${input.needExamplePct}% asking for another example, ${input.tooFastPct}% feel pace is too fast.`,
    input.doubts.length > 0
      ? `Anonymous student doubts raised:\n- ${input.doubts.join('\n- ')}`
      : 'No specific written doubts yet; focus on the core conceptual stumbling blocks for this topic.',
    'Generate a concise, high-clarity classroom support kit with: a 1-2 sentence diagnostic summary, an intuitive plain-language explanation, a concrete worked/real-world practical example, a 1-sentence pacing/teaching tip for the instructor, and 2 short conceptual multiple-choice follow-up questions to verify understanding after re-explaining.',
  ].join('\n\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are an expert pedagogy assistant supporting teachers during live classes. Keep explanations crystal clear, jargon-light, concrete, and structured so a teacher can explain them in 2 minutes and immediately check student comprehension.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          intuitiveExplanation: { type: Type.STRING },
          practicalExample: { type: Type.STRING },
          teachingTip: { type: Type.STRING },
          practiceQuestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctIndex: { type: Type.INTEGER },
                explanation: { type: Type.STRING },
              },
              required: ['question', 'options', 'correctIndex', 'explanation'],
            },
          },
        },
        required: ['summary', 'intuitiveExplanation', 'practicalExample', 'teachingTip', 'practiceQuestions'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    summary: string;
    intuitiveExplanation: string;
    practicalExample: string;
    teachingTip: string;
    practiceQuestions: Array<Omit<PracticeQuestion, 'id'>>;
  };

  return {
    summary: parsed.summary || 'Generated classroom clarification for this topic.',
    intuitiveExplanation: parsed.intuitiveExplanation || '',
    practicalExample: parsed.practicalExample || '',
    teachingTip: parsed.teachingTip || '',
    practiceQuestions: (parsed.practiceQuestions ?? []).slice(0, 3).map((q, idx) => ({
      id: `q_${Date.now().toString(36)}_${idx}`,
      question: q.question,
      options: q.options.slice(0, 4),
      correctIndex: Math.min(Math.max(0, q.correctIndex ?? 0), Math.max(0, (q.options?.length ?? 1) - 1)),
      explanation: q.explanation,
    })),
  };
}

export async function generateDoubtAnswer(input: {
  subject: string;
  topicTitle: string;
  doubtText: string;
}): Promise<string> {
  const ai = getAiClient();

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Subject: ${input.subject}\nTopic: ${input.topicTitle}\nAnonymous student question: "${input.doubtText}"\n\nProvide a clear, encouraging 2-4 sentence answer with one tiny concrete example.`,
    config: {
      systemInstruction:
        'You are a warm, clear classroom teaching assistant. Answer student doubts directly in plain language without condescension.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  return (response.text ?? '').trim();
}

export async function generateStudentTutorHelp(input: {
  subject: string;
  topic: string;
  question: string;
}): Promise<{ explanation: string; example: string; quickCheckQuestion: string }> {
  const ai = getAiClient();

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Subject: ${input.subject || 'General'}\nTopic: ${input.topic || 'Concept Review'}\nStudent asks: "${input.question}"`,
    config: {
      systemInstruction:
        'You are ClassPulse AI Tutor, helping a student understand a difficult class concept step by step. Respond concisely in JSON with a clear explanation, a practical example, and one quick self-check prompt.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          explanation: { type: Type.STRING },
          example: { type: Type.STRING },
          quickCheckQuestion: { type: Type.STRING },
        },
        required: ['explanation', 'example', 'quickCheckQuestion'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    explanation?: string;
    example?: string;
    quickCheckQuestion?: string;
  };
  return {
    explanation: parsed.explanation || 'Here is a breakdown of the concept.',
    example: parsed.example || '',
    quickCheckQuestion: parsed.quickCheckQuestion || '',
  };
}

export async function generatePostClassQuizQuestions(input: {
  subject: string;
  className: string;
  topics: string[];
  lessonNotes?: string;
  doubts?: string[];
}): Promise<PostClassQuizQuestion[]> {
  const ai = getAiClient();
  const cleanTopics = input.topics.map((t) => t.trim()).filter(Boolean);
  const topicList = cleanTopics.length > 0 ? cleanTopics : ['Core Lesson Concepts'];

  const prompt = [
    `Subject: ${input.subject}`,
    `Class / Section: ${input.className}`,
    `Topics covered during the online lesson:\n${topicList.map((t, i) => `${i + 1}. ${t}`).join('\n')}`,
    input.lessonNotes?.trim() ? `Lesson notes:\n${input.lessonNotes.trim().slice(0, 2500)}` : '',
    input.doubts && input.doubts.length > 0
      ? `Student doubts raised during class:\n- ${input.doubts.slice(0, 8).join('\n- ')}`
      : '',
    'Create EXACTLY 20 distinct multiple-choice assessment questions distributed evenly across the topics covered above. Each question must have 4 options, 1 unambiguous correctIndex (0 to 3), a topicTitle matching one of the covered topics, and a concise 1-sentence explanation.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are an experienced educator creating a comprehensive 20-question post-class assessment. Ensure exact JSON output with 20 varied conceptual, application, and problem-solving questions that accurately test student understanding of the lesson topics.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                topicTitle: { type: Type.STRING },
                question: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctIndex: { type: Type.INTEGER },
                explanation: { type: Type.STRING },
              },
              required: ['topicTitle', 'question', 'options', 'correctIndex', 'explanation'],
            },
          },
        },
        required: ['questions'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    questions?: Array<{
      topicTitle?: string;
      question?: string;
      options?: string[];
      correctIndex?: number;
      explanation?: string;
    }>;
  };

  const items = (parsed.questions ?? []).slice(0, 20);
  return items.map((q, idx) => {
    const cleanOpts = (q.options ?? []).map((o) => String(o || '').trim()).filter(Boolean).slice(0, 4);
    while (cleanOpts.length < 4) {
      cleanOpts.push(`Option ${String.fromCharCode(65 + cleanOpts.length)}`);
    }
    const rawIdx = typeof q.correctIndex === 'number' ? q.correctIndex : 0;
    const boundedIdx = Math.min(Math.max(0, Math.round(rawIdx)), cleanOpts.length - 1);
    return {
      id: `pcq_${Date.now().toString(36)}_${idx}`,
      topicTitle: String(q.topicTitle || topicList[idx % topicList.length]).trim().slice(0, 160),
      question: String(q.question || '').trim().slice(0, 600),
      options: cleanOpts,
      correctIndex: boundedIdx,
      explanation: String(q.explanation || '').trim().slice(0, 500),
    };
  });
}
