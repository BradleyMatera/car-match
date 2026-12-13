// One-shot: ensure all declared Mongoose indexes exist on the prod collections.
const mongoose = require('mongoose');

(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  const models = [
    require('../models/user'),
    require('../models/message'),
    require('../models/event'),
    require('../models/notification'),
    require('../models/passwordResetToken'),
    require('../models/emailVerificationToken'),
    require('../models/emailOutbox'),
    require('../models/emailSuppression'),
  ];
  const { ForumThread, ForumPost, ForumReport } = require('../models/forum');
  const { BusinessModel, ReviewModel, MarketplaceModel } = require('../models/business');
  models.push(ForumThread, ForumPost, ForumReport, BusinessModel, ReviewModel, MarketplaceModel);
  for (const m of models) {
    const r = await m.syncIndexes();
    console.log(m.modelName, JSON.stringify(r));
  }
  await mongoose.disconnect();
})().catch(e => { console.error(e); process.exit(1); });
