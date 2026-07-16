import { Wizard } from './wizard';
import { initCommand } from './commands/init';
import { auditCommand } from './commands/audit';
import { estimateCommand } from './commands/estimate';
import { optimizeCommand } from './commands/optimize';

Wizard.use(initCommand)
  .use(auditCommand)
  .use(estimateCommand)
  .use(optimizeCommand)
  .init();
