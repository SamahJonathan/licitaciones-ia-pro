require('dotenv').config();
const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const { createClient } = require('@supabase/supabase-js');
const { GoogleGenerativeAI } = require('google-generative-ai');

const app = express();
app.use(express.static('public'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.set('view engine', 'ejs');

// Supabase
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

// Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// Ruta principal
app.get('/', async (req, res) => {
  const {  licitaciones, error } = await supabase
    .from('licitaciones')
    .select('id, numero, nombre, estado, monto, entidad, fecha_cierre')
    .order('created_at', { ascending: false });

  res.render('index', { licitaciones: licitaciones || [] });
});

// Scrapeo
app.post('/scrape', async (req, res) => {
  const { url } = req.body;
  try {
    const { data } = await axios.get(url);
    const $ = cheerio.load(data);

    const licitacion = {
      numero: $('[data-field="Numero"] label').first().text().trim() || 'No disponible',
      nombre: $('[data-field="Nombre"] label').first().text().trim() || 'No disponible',
      estado: $('[data-field="Estado"] label').first().text().trim() || 'No disponible',
      monto: $('[data-field="Monto"] label').first().text().trim() || 'No disponible',
      fecha_cierre: $('[data-field="FechaCierre"] label').first().text().trim() || 'No disponible',
      entidad: $('[data-field="Entidad"] label').first().text().trim() || 'No disponible'
    };

    const documentos = [];
    $('#ctl00_ContentPlaceHolder1_dgDocumentos tbody tr').each((i, el) => {
      if (i === 0) return;
      const cols = $(el).find('td');
      const nombre = $(cols[0]).text().trim();
      const tipo = $(cols[1]).text().trim();
      const enlace = $(cols[2]).find('a').attr('href');
      if (enlace) documentos.push({ nombre, tipo, url: enlace });
    });

    const {  saved, error } = await supabase
      .from('licitaciones')
      .upsert({ ...licitacion, url })
      .select()
      .single();

    if (error) throw error;

    res.json({ ...licitacion, documentos, id: saved.id });
  } catch (err) {
    res.status(500).json({ error: 'Error scraping', details: err.message });
  }
});

// Chat con IA
app.post('/chat', async (req, res) => {
  const { pregunta, id_licitacion } = req.body;
  const {  licitacion, error } = await supabase
    .from('licitaciones')
    .select('*')
    .eq('id', id_licitacion)
    .single();

  if (error || !licitacion) return res.status(404).json({ error: 'No encontrada' });

  const model = genAI.getGenerativeModel({ model: 'gemini-pro' });
  const prompt = `
    Eres un asistente de licitaciones públicas chilenas.
    Usa solo esta información:
    - Número: ${licitacion.numero}
    - Nombre: ${licitacion.nombre}
    - Estado: ${licitacion.estado}
    - Monto: ${licitacion.monto}
    - Fecha de cierre: ${licitacion.fecha_cierre}
    - Entidad: ${licitacion.entidad}
    Pregunta: ${pregunta}
    Responde clara y brevemente.
  `;

  const result = await model.generateContent(prompt);
  const response = await result.response;
  const text = response.text();

  res.json({ respuesta: text });
});

app.listen(process.env.PORT || 3000, () => {
  console.log('Servidor en http://localhost:3000');
});