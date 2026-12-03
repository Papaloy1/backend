import dns from 'node:dns';
dns.setServers(['8.8.8.8', '1.1.1.1']);
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import mongoose from 'mongoose';

dotenv.config();


const app = express();

app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.json({ limit: '10mb' }));

// Cliente principal de Supabase para leer y escribir en las tablas SQL
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Cliente separado exclusivo para login y registro de usuarios
const supabaseAuth = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Conexión a MongoDB Atlas (Base de datos NoSQL)
mongoose
  .connect(process.env.MONGODB_URI)
  .then(async () => {
    console.log('Conectado correctamente a MongoDB');
    await inicializarResenasDemo();
  })
  .catch((err) => console.error('Error al conectar con MongoDB:', err.message));

// Esquema NoSQL para reseñas de productos
const resenaSchema = new mongoose.Schema({
  productoId: { type: Number, required: true, index: true },
  usuario: { type: String, required: true },
  iniciales: { type: String, required: true },
  calificacion: { type: Number, required: true, min: 1, max: 5 },
  comentario: { type: String, required: true },
  fecha: { type: String, required: true },
  imagenes: { type: [String], default: [] },
  caracteristicas: { type: [String], default: [] },
});

const Resena = mongoose.model('Resena', resenaSchema);

// Inserta reseñas iniciales en MongoDB si la colección está vacía
async function inicializarResenasDemo() {
  const total = await Resena.countDocuments();
  if (total > 0) {
    return;
  }

  await Resena.insertMany([
    {
      productoId: 1,
      usuario: 'María Rodríguez',
      iniciales: 'MR',
      calificacion: 5.0,
      comentario: 'Excelente rendimiento y muy ligera. La batería dura todo el día.',
      fecha: '12 may 2026',
      imagenes: ['https://images.unsplash.com/photo-1517336714731-489689fd1ca8?w=150'],
      caracteristicas: ['Batería', 'Diseño'],
    },
    {
      productoId: 1,
      usuario: 'Juan Pérez',
      iniciales: 'JP',
      calificacion: 4.0,
      comentario: 'Muy buena laptop, rápida y silenciosa. La pantalla tiene gran calidad.',
      fecha: '28 abr 2026',
      imagenes: ['https://images.unsplash.com/photo-1611186871348-b1ce696e52c9?w=150'],
      caracteristicas: ['Rendimiento', 'Pantalla'],
    },
    {
      productoId: 2,
      usuario: 'Laura Castro',
      iniciales: 'LC',
      calificacion: 5.0,
      comentario: 'La cámara nocturna es impresionante y el sistema responde al instante.',
      fecha: '15 abr 2026',
      imagenes: [],
      caracteristicas: ['Cámara', 'Velocidad'],
    },
  ]);

  console.log('Reseñas iniciales creadas en MongoDB');
}


// Convierte el formato de columnas SQL al formato esperado por Angular
function mapearProducto(fila, resenas = []) {
  return {
    id: Number(fila.id),
    nombre: fila.nombre,
    marca: fila.marca,
    categoria: fila.categoria,
    precio: Number(fila.precio),
    stock: Number(fila.stock),
    imagenPrincipal: fila.imagen_principal,
    galeria: Array.isArray(fila.galeria) ? fila.galeria : [fila.imagen_principal],
    vendedorCorreo: fila.vendedor_correo || 'tienda@electrosmart.com',
    vendedorNombre: fila.vendedor_nombre || 'ElectroSmart Oficial',
    resenas,
  };
}

// ==========================================
// RUTAS DE LA API REST
// ==========================================

// 1. Iniciar sesión (Login)
app.post('/api/auth/login', async (req, res) => {
  const { correo, password } = req.body;

  // Modo invitado si no se envían credenciales
  if (!correo || !password) {
    return res.json({
      autenticado: true,
      usuario: {
        nombre: 'Invitado ElectroSmart',
        correo: 'invitado@electrosmart.com',
        telefono: '',
        direccion: '',
      },
    });
  }

  // Validación de credenciales con Supabase Auth
  const { data, error } = await supabaseAuth.auth.signInWithPassword({
    email: correo,
    password,
  });

  if (error) {
    return res.status(401).json({ mensaje: 'Correo o contraseña incorrectos' });
  }

  // Buscar datos adicionales en la tabla perfiles
  const { data: perfil } = await supabase
    .from('perfiles')
    .select('*')
    .eq('correo', correo)
    .single();

  res.json({
    autenticado: true,
    usuario: {
      nombre: perfil?.nombre || data.user.email.split('@')[0],
      correo: data.user.email,
      telefono: perfil?.telefono || '',
      direccion: perfil?.direccion || '',
    },
  });
});

// 2. Registrar usuario nuevo
app.post('/api/auth/registro', async (req, res) => {
  const { nombre, correo, password, telefono, direccion } = req.body;

  if (!nombre || !correo || !password || !telefono || !direccion) {
    return res.status(400).json({ mensaje: 'Todos los campos son obligatorios' });
  }

  try {
    // Crear el usuario en Supabase Auth
    let { error: authError } = await supabaseAuth.auth.admin.createUser({
      email: correo,
      password,
      email_confirm: true,
    });

    if (authError && authError.message?.toLowerCase().includes('not allowed')) {
      const signUpRes = await supabaseAuth.auth.signUp({
        email: correo,
        password,
      });
      authError = signUpRes.error;
    }

    if (authError) {
      return res.status(400).json({ mensaje: authError.message });
    }

    // Guardar perfil completo en la tabla SQL
    const { error: perfilError } = await supabase.from('perfiles').upsert(
      {
        correo,
        nombre,
        telefono,
        direccion,
      },
      { onConflict: 'correo' }
    );

    if (perfilError) {
      return res.status(500).json({
        mensaje: 'Usuario creado, pero falló el guardado del perfil',
        detalle: perfilError.message,
      });
    }

    res.status(201).json({
      autenticado: true,
      usuario: {
        nombre,
        correo,
        telefono,
        direccion,
      },
    });
  } catch (err) {
    res.status(500).json({ mensaje: 'Error interno al registrar usuario', detalle: err.message });
  }
});

// 3. Obtener catálogo desde Supabase (Consulta SQL)
app.get('/api/productos', async (req, res) => {
  const { data, error } = await supabase
    .from('productos')
    .select('*')
    .order('id', { ascending: true });

  if (error) {
    return res.status(500).json({ mensaje: 'Error al consultar productos', detalle: error.message });
  }

  res.json(data.map((fila) => mapearProducto(fila)));
});

// 3B. Publicar un nuevo producto en el catálogo (Cliente vendedor -> Supabase SQL)
app.post('/api/productos', async (req, res) => {
  const {
    nombre,
    marca,
    categoria,
    precio,
    stock,
    imagenPrincipal,
    galeria,
    vendedorCorreo,
    vendedorNombre,
  } = req.body;

  if (!vendedorCorreo || vendedorCorreo === 'invitado@electrosmart.com') {
    return res.status(403).json({
      mensaje: 'Debes iniciar sesión con una cuenta registrada para publicar productos.',
    });
  }

  if (!nombre || !marca || !categoria || !imagenPrincipal || Number(precio) <= 0 || Number(stock) < 1) {
    return res.status(400).json({
      mensaje: 'Completa todos los campos y verifica que el precio y stock sean mayores a cero.',
    });
  }

  const listaGaleria =
    Array.isArray(galeria) && galeria.length > 0 ? galeria : [imagenPrincipal];

  const { data, error } = await supabase
    .from('productos')
    .insert([
      {
        nombre: nombre.trim(),
        marca: marca.trim(),
        categoria,
        precio: Number(precio),
        stock: Number(stock),
        imagen_principal: imagenPrincipal.trim(),
        galeria: listaGaleria,
        vendedor_correo: vendedorCorreo,
        vendedor_nombre: vendedorNombre || 'Vendedor ElectroSmart',
      },
    ])
    .select()
    .single();

  if (error) {
    return res.status(500).json({
      mensaje: 'Error al publicar el producto en Supabase',
      detalle: error.message,
    });
  }

  res.status(201).json(mapearProducto(data));
});

// 4. Consulta Mixta (Producto desde Supabase + Reseñas desde MongoDB)
app.get('/api/productos/:id', async (req, res) => {
  const productoId = Number(req.params.id);

  try {
    const [resultadoSql, resenasNoSql] = await Promise.all([
      supabase.from('productos').select('*').eq('id', productoId).single(),
      Resena.find({ productoId }).sort({ _id: -1 }).lean(),
    ]);

    if (resultadoSql.error || !resultadoSql.data) {
      return res.status(404).json({ mensaje: 'Producto no encontrado' });
    }

    res.json(mapearProducto(resultadoSql.data, resenasNoSql));
  } catch (err) {
    res.status(500).json({ mensaje: 'Error en consulta mixta', detalle: err.message });
  }
});

// 5. Guardar nueva reseña en MongoDB (Proceso NoSQL)
app.post('/api/productos/:id/resenas', async (req, res) => {
  const productoId = Number(req.params.id);
  const { usuario, iniciales, calificacion, comentario, imagenes, caracteristicas } = req.body;

  try {
    const fechaActual = new Date().toLocaleDateString('es-MX', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    const nuevaResena = await Resena.create({
      productoId,
      usuario,
      iniciales,
      calificacion: Number(calificacion),
      comentario,
      fecha: fechaActual,
      imagenes: imagenes || [],
      caracteristicas: caracteristicas || [],
    });

    res.status(201).json(nuevaResena);
  } catch (err) {
    res.status(400).json({ mensaje: 'No se pudo guardar la reseña', detalle: err.message });
  }
});

// 6. Confirmar compra y descontar stock (Proceso SQL transaccional)
app.post('/api/pedidos', async (req, res) => {
  const { usuarioCorreo, subtotal, envio, total, metodoPago, items } = req.body;
  const codigoOrden = `ORD-2026-${Math.floor(1000 + Math.random() * 9000)}`;

  const { data, error } = await supabase.rpc('procesar_compra_sql', {
    p_codigo_orden: codigoOrden,
    p_usuario_correo: usuarioCorreo,
    p_subtotal: subtotal,
    p_envio: envio,
    p_total: total,
    p_metodo_pago: metodoPago,
    p_items: items,
  });

  if (error) {
    return res.status(400).json({ mensaje: error.message });
  }

  res.status(201).json({
    id: codigoOrden,
    fecha: 'Hoy',
    subtotal,
    envio,
    total,
    metodoPago,
    estado: data.estado,
  });
});

// 7. Consultar historial de pedidos filtrado por el correo del usuario
app.get('/api/pedidos', async (req, res) => {
  const { correo } = req.query;

  if (!correo) {
    return res.json([]);
  }

  const { data, error } = await supabase
    .from('pedidos')
    .select('*, pedido_items(*)')
    .eq('usuario_correo', correo)
    .order('created_at', { ascending: false });

  if (error) {
    return res.status(500).json({ mensaje: 'Error al consultar historial', detalle: error.message });
  }

  res.json(data);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor backend ejecutándose en http://localhost:${PORT}`);
});