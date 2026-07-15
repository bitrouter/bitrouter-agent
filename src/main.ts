import { Wizard } from './wizard';
import { initCommand } from './commands/init';
import { auditCommand } from './commands/audit';
import { estimateCommand } from './commands/estimate';

Wizard.use(initCommand).use(auditCommand).use(estimateCommand).init();
