const supabase = require('../config/supabase');

async function logAudit({ userId = null, action, entity, entityId = null, details = null }) {
  try {
    const { error } = await supabase.from('audit_logs').insert([
      {
        user_id: userId,
        action,
        entity,
        entity_id: entityId ? String(entityId) : null,
        details,
      },
    ]);
    if (error) {
      console.error('Audit log yozishda xato:', error.message);
    }
  } catch (err) {
    console.error('Audit log kutilmagan xato:', err.message);
  }
}

module.exports = { logAudit };
